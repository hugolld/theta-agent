#!/usr/bin/env python3
"""Ask the cluster for one job's state, over ssh, as one fixed query.

The lifecycle's watch step. ONE ssh call carries the whole compound command:
squeue for the live queue answer, a marker line, then sacct's accounting
answer -- so a job the queue no longer holds still answers from accounting
(one transport round trip, never a poll loop). Accounting sees a job
finished within the last 14 days (--starttime now-14days); an older id
answers UNKNOWN. The parse rules:

- rows before the marker -> squeue's answer: the %T state, plus the
  partition, the elapsed time, and (unless the job is running, where the
  reason field carries the allocated node list and no record carries a node
  name) the scheduler's reason;
- no queue row -> sacct's first row: its State, plus its elapsed time;
- neither -> state UNKNOWN, an answer, not a failure.

A well-formed id the queue does not hold makes squeue fail with "invalid job
id" -- the not-in-the-queue answer, not an error. Any other squeue failure
is a remote command failure (3) with its stderr redacted and relayed.

Poll with discipline: one status call per check, a wait between checks,
never a loop. A job still queued after unusually long is a report to the
researcher, not a reason to resubmit; a submitted job outlives this session
(a durable run), so record the job id first and it is safe to close.

Exit codes -- the documented contract (see SKILL.md):
  0  success; the record is one JSON object on stdout (state UNKNOWN included)
  1  usage error or refused precheck (nothing was sent)
  2  transport failure (ssh could not reach the cluster)
  3  remote command failure (Slurm refused something)
  4  reserved
  5  credentials unusable (the connection file, or ssh's own auth refusal)

Usage:
  python3 status.py --job-id ID [--record FILE]

Output: {"gateway": "hebmu-cluster-slurm", "job_id": ID, "state": STATE,
"observed": <YYYY-MM-DD UTC>, ...} -- partition, elapsed, and reason ride
along when the answer carried them. With --record, the record on disk (when
the file exists) is merged under the fresh keys -- they win -- written back,
and the merged record is printed; without it, the fresh record only.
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
    EXIT_REMOTE,
    GATEWAY,
    SACCT_FORMAT,
    SACCT_MARK,
    SACCT_STARTTIME,
    SQUEUE_FORMAT,
    Parser,
    _NODE_LIST_STATES,
    classify_exit,
    compound,
    emit,
    fail,
    finish_record,
    is_unknown_job,
    load_config,
    parse_job_id,
    quote_tokens,
    record_precheck,
    require_python,
    scrub_node_lists,
    ssh_run,
    last_line,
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
    """The one compound remote command: squeue, the marker, sacct. The
    operators and the stderr redirection stay unquoted -- they are the
    shell's, not data; every token is shlex-quoted."""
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
        f"{compound(squeue, ';', ['echo', SACCT_MARK])} ; "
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
        if reason and state not in _NODE_LIST_STATES:
            # Under RUNNING the reason column carries the allocated node list,
            # and a node name never reaches a record (the skill's leak rule).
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
        # The queue's failure is neither the not-found answer nor swallowed by
        # an accounting row: a real squeue failure, not an UNKNOWN.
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
    emit(finish_record(args.record, existing, fresh))
    return EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())
