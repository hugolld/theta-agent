#!/usr/bin/env python3
"""Ask the cluster for one job's state, over ssh, as one fixed query.

ONE ssh call carries the whole compound command: squeue for the live queue
answer, a marker line, then sacct's accounting answer -- so a job the queue
no longer holds still answers from accounting. Accounting sees a job
finished within the last 14 days; an older id answers UNKNOWN, an answer
and not a failure.

Exit codes -- the documented contract (see SKILL.md):
  0  success; the record is one JSON object on stdout (state UNKNOWN included)
  1  usage error or refused precheck (nothing was sent)
  2  transport failure (ssh could not reach the cluster)
  3  remote command failure (Slurm refused something)
  4  reserved
  5  credentials unusable (the connection config file, or ssh's own auth refusal)

Usage:
  python3 status.py --job-id ID [--record FILE]

Output: {"gateway": "hebmu-cluster-slurm", "job_id": ID, "state": STATE,
"observed": <YYYY-MM-DD UTC>, ...} -- partition, elapsed, and reason ride
along when the answer carried them. With --record, the record on disk (when
the file exists) is merged under the fresh keys -- they win -- written back,
and the merged record is printed; without it, the fresh record only. A
record file that cannot be written refuses before any connection; a write
that fails after the cluster acted leaves the merged record on stdout, the
failure named on stderr, and the exit at 0. The record is one job's: an
answer naming a different job id starts the script-written keys over
(keys you added survive), and one status answer replaces the whole
earlier one.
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
    EXIT_REMOTE,
    GATEWAY,
    NODE_LIST_STATES,
    OBSERVATION_KEYS,
    SACCT_FORMAT,
    SACCT_MARK,
    SACCT_STARTTIME,
    SQUEUE_FORMAT,
    Parser,
    classify_exit,
    compound,
    fail,
    finish_record,
    is_unknown_job,
    last_line,
    load_config,
    parse_job_id,
    quote_tokens,
    record_precheck,
    require_python,
    scrub_node_lists,
    ssh_run,
    today_utc,
)


def build_parser() -> Parser:
    parser = Parser(
        prog="status.py",
        description="Ask the cluster for one job's state with one fixed squeue and "
        "sacct query over ssh; the answer lands in the job record.",
    )
    parser.add_argument("--job-id", required=True, help="the job's Slurm id (digits)")
    parser.add_argument("--record", help="the job-record file to merge into (new keys win; written back and printed)")
    return parser


def status_command(job_id: str) -> str:
    """The one compound remote command: squeue, the marker, sacct."""
    squeue = ["squeue", "--noheader", f"--format={SQUEUE_FORMAT}", "--job", job_id]
    sacct = [
        "sacct",
        "-j",
        job_id,
        "-X",
        "--noheader",
        "--parsable2",
        "--starttime",
        SACCT_STARTTIME,
        f"--format={SACCT_FORMAT}",
    ]
    return (
        f"{compound(squeue, ['echo', SACCT_MARK], operator=';')} ; "
        f"{quote_tokens(sacct)} 2>/dev/null || true"
    )


def parse_status(job_id: str, stdout: str, stderr_text: str) -> dict[str, str]:
    """One transport round trip's answer to the record's state fields."""
    mark_at = stdout.find(SACCT_MARK)
    if mark_at == -1:
        queue_part, sacct_part = stdout, ""
    else:
        queue_part = stdout[:mark_at]
        sacct_part = stdout[mark_at + len(SACCT_MARK) :]
    queue_rows = [line for line in queue_part.splitlines() if line.strip()]
    sacct_rows = [line for line in sacct_part.splitlines() if line.strip()]
    fields: dict[str, str] = {}
    if queue_rows:
        parts = queue_rows[0].split("|")
        state = parts[1].strip() if len(parts) > 1 else ""
        fields["state"] = state or "UNKNOWN"
        if len(parts) > 3 and parts[3].strip():
            fields["partition"] = parts[3].strip()
        if len(parts) > 4 and parts[4].strip():
            fields["elapsed"] = parts[4].strip()
        reason = parts[5].strip() if len(parts) > 5 else ""
        if reason and state not in NODE_LIST_STATES:
            fields["reason"] = scrub_node_lists(reason)
    elif sacct_rows:
        parts = sacct_rows[0].split("|")
        state = parts[1].strip() if len(parts) > 1 else ""
        fields["state"] = state or "UNKNOWN"
        if len(parts) > 2 and parts[2].strip():
            fields["elapsed"] = parts[2].strip()
    else:
        fields["state"] = "UNKNOWN"
    if (
        fields["state"] == "UNKNOWN"
        and not queue_rows
        and stderr_text.strip()
        and not is_unknown_job(stderr_text)
    ):
        fail(f"squeue failed for job {job_id}: {last_line(stderr_text)}", EXIT_REMOTE)
    return fields


def main(argv: list[str] | None = None) -> int:
    require_python()
    args = build_parser().parse_args(argv)
    job_id = parse_job_id(args.job_id)
    existing = record_precheck(args.record)
    config = load_config()
    code, out, stderr = ssh_run(config, status_command(job_id))
    classify_exit(code, stderr, "the status query")
    fields = parse_status(job_id, out.decode("utf-8", "replace"), stderr)
    fresh = {"gateway": GATEWAY, "job_id": job_id, "observed": today_utc(), **fields}
    return finish_record(args.record, existing, fresh, replaces=OBSERVATION_KEYS)


if __name__ == "__main__":
    raise SystemExit(main())
