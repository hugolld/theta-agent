#!/usr/bin/env python3
"""Submit one run's rendered sbatch script to the cluster, over ssh.

The job body is wrapped in a rendered script -- the shebang, the forced
job-name/output/error directives, the allowed directives from the flags,
a blank line, then the body verbatim -- pushed into `<runs_root>/<run_name>`
as `job.sbatch`, and handed to sbatch in the run directory, all over one
ssh connection (one remote command: mkdir, untar, cd, sbatch). Everything
is checked before the cluster sees a byte.

Exit codes -- the documented contract (see SKILL.md):
  0  success; the record is one JSON object on stdout
  1  usage error or refused precheck (nothing was sent)
  2  transport failure (ssh could not reach the cluster)
  3  remote command failure (Slurm or tar refused something)
  4  reserved
  5  credentials unusable (the connection config file, or ssh's own auth refusal)

Usage:
  python3 submit.py --run-name NAME --body FILE
      [--partition P] [--time HH:MM:SS] [--mem MB] [--ntasks N]
      [--cpus-per-task N] [--gres gpu:N] [--record FILE]

Output: {"gateway": "hebmu-cluster-slurm", "job_id": "<digits>", "run_name":
NAME, "template": null, "arguments_digest": <sha256 of the rendered
job.sbatch bytes>, "observed": <YYYY-MM-DD UTC>} -- no `state`: submit did
not observe Slurm state. With --record, the record on disk (when the file
exists) is merged under it -- the fresh keys win -- written back, and the
merged record is printed; without it, the fresh record only. A record
file that cannot be written refuses before any connection; a write that
fails after the cluster acted leaves the merged record on stdout, the
failure named on stderr, and the exit at 0. The record is one job's: an
answer naming a different job id starts the script-written keys over
(keys you added survive), and one status answer replaces the whole
earlier one.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
# Keep the checkout pure: importing _common would otherwise drop a __pycache__
# directory into the skill tree, which ships in the package and dirties the
# git-status proofs the dogfood gate runs on.
sys.dont_write_bytecode = True

from _common import (  # noqa: E402
    DEFAULT_PARTITIONS,
    EXIT_REMOTE,
    EXIT_USAGE,
    GATEWAY,
    MAX_CPUS_PER_TASK,
    MAX_GPUS,
    MAX_MEM_MB,
    MAX_NTASKS,
    MAX_WALLTIME_SECONDS,
    Parser,
    build_tar,
    check_directives,
    classify_exit,
    compound,
    fail,
    finish_record,
    format_walltime,
    load_config,
    parse_run_name,
    record_precheck,
    refuse_sbatch_lines,
    require_python,
    run_dir,
    ssh_run,
    submitted_job_id,
    today_utc,
)

SCRIPT_NAME = "job.sbatch"


def build_parser() -> Parser:
    parser = Parser(
        prog="submit.py",
        description="Render and submit one run's sbatch script on the cluster, over "
        "ssh; the directives stay inside the allow-list and its ceilings, and the "
        "answer starts the job record.",
    )
    parser.add_argument("--run-name", required=True, help="the run's name (1-64 of letters, digits, '-' and '_'); names its run directory")
    parser.add_argument("--body", required=True, help="the job body file (no #SBATCH lines; the renderer adds the directives)")
    parser.add_argument("--partition", help=f"the partition to run in (allowed here: {', '.join(DEFAULT_PARTITIONS)})")
    parser.add_argument("--time", help=f"the walltime limit, Slurm form (at most {format_walltime(MAX_WALLTIME_SECONDS)})")
    parser.add_argument("--mem", help=f"the memory limit in megabytes (at most {MAX_MEM_MB})")
    parser.add_argument("--ntasks", help=f"the task count (at most {MAX_NTASKS})")
    parser.add_argument("--cpus-per-task", help=f"the per-task CPU count (at most {MAX_CPUS_PER_TASK})")
    parser.add_argument("--gres", help=f"the GPU request, gpu:N (whole GPUs only, N at most {MAX_GPUS})")
    parser.add_argument("--record", help="the job-record file to merge into (new keys win; written back and printed)")
    return parser


def directives_from_args(args: argparse.Namespace) -> dict[str, str]:
    """The flags as directive keys; `check_directives` owns every refusal.
    `--mem` takes whole megabytes, the one flag whose command-line grammar
    differs from the directive's Slurm sizes."""
    raw: dict[str, str] = {}
    if args.partition is not None:
        raw["partition"] = args.partition
    if args.time is not None:
        raw["time"] = args.time
    if args.mem is not None:
        if not args.mem.isdigit():
            fail(
                f"--mem must be a whole number of megabytes (at most {MAX_MEM_MB}), got {args.mem!r}",
                EXIT_USAGE,
            )
        raw["mem"] = f"{args.mem}M"
    if args.ntasks is not None:
        raw["ntasks"] = args.ntasks
    if args.cpus_per_task is not None:
        raw["cpus-per-task"] = args.cpus_per_task
    if args.gres is not None:
        raw["gres"] = args.gres
    return check_directives(raw)


def render_script(run_name: str, directives: dict[str, str], body: bytes) -> bytes:
    lines = [
        "#!/bin/bash",
        f"#SBATCH --job-name=theta-{run_name}",
        "#SBATCH --output=slurm-%j.out",
        "#SBATCH --error=slurm-%j.err",
    ]
    lines += [f"#SBATCH --{key}={directives[key]}" for key in sorted(directives)]
    return ("\n".join(lines) + "\n\n").encode("utf-8") + body


def job_id_from_answer(stdout: bytes) -> str:
    """The digits of sbatch's answer, or exit 3: the scheduler spoke without
    naming a job."""
    job_id = submitted_job_id(stdout)
    if job_id is None:
        answer = stdout.decode("utf-8", "replace").strip()[:200]
        fail(f"sbatch answered without a job id: {answer!r}", EXIT_REMOTE)
    return job_id


def main(argv: list[str] | None = None) -> int:
    require_python()
    args = build_parser().parse_args(argv)
    run_name = parse_run_name(args.run_name)
    directives = directives_from_args(args)
    body = refuse_sbatch_lines(args.body, "--body")
    rendered = render_script(run_name, directives, body)
    existing = record_precheck(args.record)
    config = load_config()
    remote = run_dir(config, run_name)

    code, out, stderr = ssh_run(
        config,
        compound(
            ["mkdir", "-p", remote],
            ["tar", "-x", "-f", "-", "-C", remote],
            ["cd", remote],
            ["sbatch", SCRIPT_NAME],
        ),
        build_tar([(SCRIPT_NAME, rendered)]),
    )
    classify_exit(code, stderr, "the submit step")
    job_id = job_id_from_answer(out)

    import hashlib  # lazy: --help must not pay for it

    fresh = {
        "gateway": GATEWAY,
        "job_id": job_id,
        "run_name": run_name,
        "template": None,
        "arguments_digest": hashlib.sha256(rendered).hexdigest(),
        "observed": today_utc(),
    }
    return finish_record(args.record, existing, fresh)


if __name__ == "__main__":
    raise SystemExit(main())
