#!/usr/bin/env python3
"""Stage a run's files into its run directory on the cluster, over ssh.

The job body and the inputs travel as one plain tar stream on ssh's stdin,
never in the command text, under their basenames only -- so the run
directory is flat, and two files sharing a basename refuse. One ssh
connection: mkdir and untar run as one remote command.

Exit codes -- the documented contract (see SKILL.md):
  0  success; the staged line is one JSON object on stdout
  1  usage error or refused precheck (nothing was sent)
  2  transport failure (ssh could not reach the cluster)
  3  remote command failure (mkdir or tar refused something)
  4  reserved
  5  credentials unusable (the connection config file, or ssh's own auth refusal)

Usage:
  python3 stage.py --run-name NAME --body FILE [--input FILE]...

Output: {"staged": true, "run": NAME, "files": N, "digest": <sha256 of the
body's bytes>} -- not a job record.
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
    EXIT_USAGE,
    Parser,
    build_tar,
    classify_exit,
    compound,
    emit,
    fail,
    load_config,
    parse_run_name,
    refuse_sbatch_lines,
    require_python,
    run_dir,
    ssh_run,
)


def build_parser() -> Parser:
    parser = Parser(
        prog="stage.py",
        description="Stage a run's job body and inputs into its run directory on the "
        "cluster, over ssh; refuses any file that carries a #SBATCH line.",
    )
    parser.add_argument("--run-name", required=True, help="the run's name (1-64 of letters, digits, '-' and '_'); names its run directory")
    parser.add_argument("--body", required=True, help="the job body file (no #SBATCH lines; submit.py renders the directives)")
    parser.add_argument("--input", action="append", default=[], help="an input file to stage beside the body (repeatable)")
    return parser


def collect_files(args: argparse.Namespace) -> list[tuple[str, bytes]]:
    paths = [args.body, *args.input]
    seen: set[str] = set()
    staged: list[tuple[str, bytes]] = []
    for index, path in enumerate(paths):
        name = Path(path).name
        if name in seen:
            fail(
                f"two staged files share the basename {name!r} (the run directory's "
                "layout is flat); rename one of them. Nothing was sent",
                EXIT_USAGE,
            )
        seen.add(name)
        data = refuse_sbatch_lines(path, "--body" if index == 0 else "--input")
        staged.append((name, data))
    return staged


def main(argv: list[str] | None = None) -> int:
    require_python()
    args = build_parser().parse_args(argv)
    run_name = parse_run_name(args.run_name)
    staged = collect_files(args)
    import hashlib  # lazy: --help must not pay for it

    digest = hashlib.sha256(staged[0][1]).hexdigest()
    config = load_config()
    remote = run_dir(config, run_name)
    code, _, stderr = ssh_run(
        config,
        compound(["mkdir", "-p", remote], ["tar", "-x", "-f", "-", "-C", remote]),
        build_tar(staged),
    )
    classify_exit(code, stderr, "the stage step")
    emit({"staged": True, "run": run_name, "files": len(staged), "digest": digest})
    return EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())
