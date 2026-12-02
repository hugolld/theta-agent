#!/usr/bin/env python3
"""Ask the cluster to cancel one job, over ssh.

The lifecycle's escape hatch, and a destructive call: ONE ssh call runs
`scancel <job id>`, and the researcher confirms it through the script gate
before it runs -- never send it on your own initiative, and a refused
confirm stays refused. Success means the cancellation was requested, not
observed: the record carries no `state` (only a status call observes Slurm
state); a follow-up status shows what became of the job.

Exit codes -- the documented contract (see SKILL.md):
  0  success; the record is one JSON object on stdout
  1  usage error or refused precheck (nothing was sent)
  2  transport failure (ssh could not reach the cluster)
  3  remote command failure (Slurm refused something, e.g. an unknown id)
  4  reserved
  5  credentials unusable (the connection file, or ssh's own auth refusal)

Usage:
  python3 cancel.py --job-id ID [--record FILE]

Output: {"gateway": "hebmu-cluster-slurm", "job_id": ID, "observed":
<YYYY-MM-DD UTC>, "cancel": "requested"} -- no `state`. With --record, the
record on disk (when the file exists) is merged under the fresh keys -- they
win -- written back, and the merged record is printed; without it, the fresh
record only.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
# Keep the checkout pure: importing _common would otherwise drop a __pycache__
# directory into the skill tree, which ships in the package and dirties the
# git-status proofs the dogfood gate runs on.
sys.dont_write_bytecode = True

from _common import (  # noqa: E402
    EXIT_SUCCESS,
    GATEWAY,
    Parser,
    classify_exit,
    emit,
    finish_record,
    load_config,
    parse_job_id,
    quote_tokens,
    record_precheck,
    require_python,
    ssh_run,
    today_utc,
)


def build_parser() -> Parser:
    parser = Parser(
        prog="cancel.py",
        description="Cancel one job on the cluster over ssh; the researcher confirms "
        "it through the script gate, and the answer is a request, not an observed state.",
    )
    parser.add_argument("--job-id", required=True, help="the job's Slurm id (digits)")
    parser.add_argument("--record", help="the job-record file to merge into (new keys win; written back and printed)")
    return parser


def main(argv: list[str] | None = None) -> int:
    require_python()
    args = build_parser().parse_args(argv)
    job_id = parse_job_id(args.job_id)
    existing = record_precheck(args.record)
    config = load_config()
    code, _, stderr = ssh_run(config, quote_tokens(["scancel", job_id]))
    classify_exit(code, stderr, "the cancel step")
    fresh = {
        "gateway": GATEWAY,
        "job_id": job_id,
        "observed": today_utc(),
        "cancel": "requested",
    }
    emit(finish_record(args.record, existing, fresh))
    return EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())
