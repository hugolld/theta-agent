#!/usr/bin/env python3
"""Submit one run's rendered sbatch script to the cluster, over ssh.

The lifecycle's second step, and the record's start: the job body is wrapped
in a rendered script -- the shebang, the forced job-name/output/error
directives, the allowed directives from the flags (sorted by key), a blank
line, then the body verbatim -- pushed into `<runs_root>/<run_name>` as
`job.sbatch`, and handed to sbatch in the run directory. The job id sbatch
answers becomes the record's handle.

Directives stay inside the ported allow-list and its ceilings (the command
guard the compute gateway enforces server-side, ADR 0010 keeps it in the
researcher's checkout): cpus-per-task, gres, mem, ntasks, partition, time,
each value one safe token under its ceiling. The job body carries no #SBATCH
lines -- the renderer owns them; the refusal names the file and the line and
happens before any connection. Everything is checked before the cluster sees
a byte: a refused submit never ran, never staged, never submitted.

Exit codes -- the documented contract (see SKILL.md):
  0  success; the record is one JSON object on stdout
  1  usage error or refused precheck (nothing was sent)
  2  transport failure (ssh could not reach the cluster)
  3  remote command failure (Slurm or tar refused something)
  4  reserved
  5  credentials unusable (the connection file, or ssh's own auth refusal)

Usage:
  python3 submit.py --run-name NAME --body FILE
      [--partition P] [--time HH:MM:SS] [--mem MB] [--ntasks N]
      [--cpus-per-task N] [--gres gpu:N] [--record FILE]

Output: {"gateway": "hebmu-cluster-slurm", "job_id": "<digits>", "run_name":
NAME, "template": null, "arguments_digest": <sha256 of the rendered
job.sbatch bytes>, "observed": <YYYY-MM-DD UTC>} -- no `state`: submit did
not observe Slurm state. With --record, the record on disk (when the file
exists) is merged under it -- the fresh keys win -- written back, and the
merged record is printed; without it, the fresh record only.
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
    EXIT_SUCCESS,
    EXIT_REMOTE,
    EXIT_USAGE,
    GATEWAY,
    Parser,
    build_tar,
    check_directives,
    classify_exit,
    compound,
    emit,
    fail,
    finish_record,
    load_config,
    parse_run_name,
    quote_tokens,
    record_precheck,
    refuse_sbatch_lines,
    require_python,
    run_dir,
    ssh_run,
    submitted_job_id,
    today_utc,
)

#: sbatch's script file name inside the run directory.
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
    parser.add_argument("--partition", help="the partition to run in (allowed here: cpu)")
    parser.add_argument("--time", help="the walltime limit, Slurm form (at most 24:00:00)")
    parser.add_argument("--mem", help="the memory limit in megabytes (at most 65536)")
    parser.add_argument("--ntasks", help="the task count (at most 16)")
    parser.add_argument("--cpus-per-task", help="the per-task CPU count (at most 16)")
    parser.add_argument("--gres", help="the GPU request, gpu:N (whole GPUs only, N at most 1)")
    parser.add_argument("--record", help="the job-record file to merge into (new keys win; written back and printed)")
    return parser


def _count_flag(raw: str | None, flag: str, ceiling: int) -> str | None:
    """A digits-only count flag, within its ceiling -- checked before any
    connection, naming the flag."""
    if raw is None:
        return None
    if not raw.isdigit():
        fail(f"{flag} must be a whole number (at most {ceiling}), got {raw!r}", EXIT_USAGE)
    return raw


def directives_from_args(args: argparse.Namespace) -> dict[str, str]:
    """The flags as raw directive values; check_directives holds the
    allow-list and the ceilings."""
    raw: dict[str, str] = {}
    if args.partition is not None:
        raw["partition"] = args.partition
    if args.time is not None:
        raw["time"] = args.time
    if args.mem is not None:
        if not args.mem.isdigit():
            fail(f"--mem must be a whole number of megabytes (at most 65536), got {args.mem!r}", EXIT_USAGE)
        raw["mem"] = f"{args.mem}M"
    ntasks = _count_flag(args.ntasks, "--ntasks", 16)
    if ntasks is not None:
        raw["ntasks"] = ntasks
    cpus = _count_flag(args.cpus_per_task, "--cpus-per-task", 16)
    if cpus is not None:
        raw["cpus-per-task"] = cpus
    if args.gres is not None:
        raw["gres"] = args.gres
    return check_directives(raw)


def render_script(run_name: str, directives: dict[str, str], body: bytes) -> bytes:
    """The rendered job.sbatch: the shebang, the forced directives, the
    allowed ones sorted by key, a blank line, then the body verbatim."""
    lines = [
        "#!/bin/bash",
        f"#SBATCH --job-name=theta-{run_name}",
        "#SBATCH --output=slurm-%j.out",
        "#SBATCH --error=slurm-%j.err",
    ]
    lines += [f"#SBATCH --{key}={directives[key]}" for key in sorted(directives)]
    return ("\n".join(lines) + "\n\n").encode("utf-8") + body


def parse_job_id(stdout: bytes) -> str:
    """The digits sbatch answered with, or a remote failure: anything else
    on that stream means the scheduler declined the submission."""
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

    code, _, stderr = ssh_run(config, quote_tokens(["mkdir", "-p", remote]))
    classify_exit(code, stderr, "the submit step")
    code, _, stderr = ssh_run(
        config,
        quote_tokens(["tar", "-x", "-f", "-", "-C", remote]),
        build_tar([(SCRIPT_NAME, rendered)]),
    )
    classify_exit(code, stderr, "the submit step")
    code, out, stderr = ssh_run(config, compound(["cd", remote], "&&", ["sbatch", SCRIPT_NAME]))
    classify_exit(code, stderr, "the submit step")
    job_id = parse_job_id(out)

    import hashlib  # lazy: --help must not pay for it

    fresh = {
        "gateway": GATEWAY,
        "job_id": job_id,
        "run_name": run_name,
        "template": None,
        "arguments_digest": hashlib.sha256(rendered).hexdigest(),
        "observed": today_utc(),
    }
    emit(finish_record(args.record, existing, fresh))
    return EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())
