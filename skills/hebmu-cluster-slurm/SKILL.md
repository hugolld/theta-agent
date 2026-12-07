---
name: hebmu-cluster-slurm
description: Theta's HEBMU-first compute path - five fixed scripts (stage, submit, status, fetch, cancel) own the SSH and Slurm argv over the researcher's SSH identity, with the sbatch directive allow-list and its ceilings in code, one job-record JSON line per call, and stderr redacted. Use when a research task needs cluster compute on the HEBMU cluster and no compute gateway is registered; the researcher confirms submit and cancel through the script gate, and every job closes out as a job record in the project notebook.
allowed-tools: Read Bash
license: MIT
metadata:
  version: "0.3.0"
  authorship: self-authored
---

# HEBMU cluster Slurm

The **HEBMU-first compute path** (ADR 0010): five **fixed scripts** drive
Slurm over the researcher's own SSH identity — no MCP server, no port
forward, no bearer token. Each script owns its SSH and Slurm argv and no
shell sits between the script and SSH; the model shapes the arguments, the
scripts shape everything the cluster sees. Jobs live in Slurm, and the job
record in the project notebook is the handle a later session resumes from.

The compute gateway (`theta-compute`, hosted separately at
github.com/hugolld/theta-compute) stays the route for a deployment that
needs its server-side bounds and audit line. When that gateway is
registered in a session, follow the deployment's own documentation
instead — never mix the two paths for one run.

## Before the first call

One owner-owned **connection config file** names the cluster:

```json
{"ssh_host": "<an alias from the researcher's SSH config>",
 "runs_root": "<absolute path on the cluster holding the run directories>"}
```

It lives at `~/.config/theta/cluster.json`; the environment variable
`THETA_CLUSTER_CONFIG` overrides the path. The researcher owns the file —
never create or edit it yourself; ask. A missing or malformed file is exit
5, the message names the file, and nothing is sent. Requires Python 3.11+
(standard library only) locally; the cluster side needs `tar`, `sbatch`,
`squeue`, `sacct`, and `scancel` on PATH.

**Windows is untested on this path.** The fixed scripts are stdlib Python
with argv-array ssh calls and no shell between the script and ssh, so the
path should cross a Windows OpenSSH client unchanged, but no run has
exercised it — treat Windows as unverified, not supported. There, run
`python` or `py`; a Store install may also answer to `python3`, but the
plain names are the portable choice. The versioned fallbacks read
`py -3.13`, `py -3.12`, `py -3.11` — the scripts' version message keeps
the POSIX names. Under PowerShell, `\` does not continue a line, so write
each invocation on one line. The script gate binds pi's bash tool only.
A session configured with the powershell tool instead gets no confirm on
submit or cancel, so keep cluster work on the bash tool, where the
gate's confirm stands.

## The lifecycle

One run of the loop, in order. One `--run-name` per compute task — it names
the run directory under `runs_root` on the cluster (1-64 of letters, digits,
`-`, `_`); never mix two tasks' files in one run.

```bash
python3 scripts/stage.py --run-name run-1 --body job.sh [--input data.csv ...]
python3 scripts/submit.py --run-name run-1 --body job.sh \
    [--partition cpu] [--time 02:00:00] [--mem 4096] [--ntasks 1] \
    [--cpus-per-task 4] [--gres gpu:1] [--record run.json]
python3 scripts/status.py --job-id 1871001 --record run.json
python3 scripts/fetch.py --run-name run-1 --out artifacts/ --record run.json
python3 scripts/cancel.py --job-id 1871001 --record run.json
```

- **Stage** writes the body and inputs into the run directory as one flat
  tar stream (plain basenames — two files sharing a basename refuse). The
  body and inputs must carry no `#SBATCH` lines; the renderer in submit
  owns the directives, and a refusal names the file and the line before
  anything is sent.
- **Submit** renders `job.sbatch` — the shebang, forced `job-name`
  (`theta-<run-name>`), `output`, and `error`, the allowed directives from
  the flags sorted by key, a blank line, then the body verbatim — pushes it,
  and runs `sbatch` in the run directory. The allow-list is `cpus-per-task`,
  `gres`, `mem`, `ntasks`, `partition`, `time`, each value one safe token
  under its ceiling (partitions `cpu` here; 24:00:00 walltime; 65536 MB;
  16 tasks; 16 CPUs per task; `gpu:N` with N at most 1). The answer's job id
  starts the job record.
- **Status** is ONE fixed query per check — squeue first, then sacct for a
  job the queue no longer holds (accounting looks back 14 days; an older id
  answers UNKNOWN). Neither source answering is state `UNKNOWN`, an answer,
  not a failure.
- **Fetch** brings the run directory back into `--out` under safe rules —
  regular files and directories only, relative paths, no `..`, no symlinks,
  at most 2000 files and 512 MiB of file bytes — and a violation aborts
  naming the member. The manifest (paths and sizes, never contents) rides
  the job record.
- **Cancel** runs `scancel` and records a *requested* cancellation — it
  never observes state; follow with a status call.

## The job record

Every script but `stage.py` prints one job-record JSON line on stdout —
`gateway` (`hebmu-cluster-slurm`), `job_id`, `run_name`, `template` (null —
no registered templates on this path), `arguments_digest`, `state` once a
status answered, `observed`, and `artifacts` once fetch answered.
`--record FILE` chains them across calls: the file on disk (when it exists)
is read before any connection, the script's fresh keys win over it, and the
merged record is written back and printed — so one file carries the whole
run:

```bash
python3 scripts/submit.py --run-name run-1 --body job.sh --record run.json
python3 scripts/status.py --job-id 1871001 --record run.json   # wait between checks
python3 scripts/fetch.py --run-name run-1 --out artifacts/ --record run.json
python3 <theta-notebook-skill-dir>/scripts/notebook.py \
    --method "TEXT" --job-record run.json --grade re-executed
```

A record file that cannot be written refuses before any connection — exit
1, nothing sent. When the write fails after the cluster has acted, the
merged record is still on stdout, stderr names the failed write, and the
exit is 0: the job exists, so save stdout into the record file and never
resubmit. The chain is one job's: an answer naming a different job or run
starts the script-written keys over — keys you added yourself survive —
and one status answer replaces the whole earlier observation, so a stale
`reason` from a pending poll never outlives its state.

Record through `theta-notebook`'s recorder as a method entry, in the
research project's workspace, after the run closes out. The grade is
`re-executed` once the artifacts were fetched (the recorder refuses it
without the manifest) and `asserted` otherwise. A recorded job id is
durable: a later session can poll the same id or re-fetch without this
session's memory.

## Poll discipline

- One status call per check. Wait between checks — minutes, not seconds;
  a queued job waits on the scheduler and tight polling changes nothing.
  Between checks, do other work or end the turn — never loop.
- A job still queued after unusually long is a report to the researcher,
  not a reason to resubmit.
- Long jobs survive the session: record the job id first (submit already
  did), then it is safe to close the laptop; a later session resumes from
  the notebook.

## The script gate

`submit.py` and `cancel.py` are destructive, so the package's script gate
asks the researcher before either runs — a bash command naming one of those
script paths triggers the confirm. State what is about to run and let the
answer land; a refusal stays refused — never retry it unprompted.
`stage.py`, `status.py`, and `fetch.py` run ungated.

## Exit codes

The exit code is the contract — branch on it, never on the presence of
output:

| Code | Meaning |
|---|---|
| 0 | success — the answer is exactly one JSON object on stdout, one line (`--help` is the one text exception); `UNKNOWN` state is an answer, not a failure |
| 1 | usage error or refused precheck — bad arguments, an over-ceiling directive, a `#SBATCH` line in a body; the stderr names the file or flag, and nothing was sent |
| 2 | transport failure — ssh could not reach the cluster; check the connection, then retry once |
| 3 | remote command failure — Slurm or tar refused something, or the fetched stream broke the safe-extraction rules |
| 4 | reserved |
| 5 | credentials unusable — the connection config file is missing or malformed (nothing was sent), or ssh refused the identity |

## Boundaries

- The scripts own the SSH and Slurm argv. A session could hand-write its
  own ssh command — nothing prevents it — and the script gate binds only
  the fixed scripts. That is a recorded limit (ADR 0010): for cluster work
  use these scripts, not a hand-written ssh command.
- Never put a cluster account name, node name, real SSH alias, or node
  list in an output, a note, or a report. Relay records and refusals with
  the placeholder values the scripts themselves carry; the scripts redact
  the SSH alias, the login name and the host that ssh's own messages name,
  the runs root, and node names in every message they relay, and status
  drops the reason column where it would carry the node list. This path
  assumes a direct connection: a jump host (`ProxyJump`) is outside that
  redaction.
- The allow-list and ceilings live in this checkout, not on a server (ADR
  0010's accepted loss). Do not edit a rendered `job.sbatch` on the cluster
  or resubmit around a refusal.
- stage.py reads every staged file into memory to tar it; inputs past a few
  hundred MB are a report to the researcher, not a stage call. fetch.py
  holds its stream in memory under the 512 MiB ceiling; a bigger run
  directory does not fetch.
- A zero-progress status (`UNKNOWN`) after a transport hiccup is not a
  submit failure — never resubmit a job whose id you already hold; cancel
  is the researcher's call, through the gate.
