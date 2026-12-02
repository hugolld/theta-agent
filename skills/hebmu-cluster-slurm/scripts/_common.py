#!/usr/bin/env python3
"""Shared layer for the hebmu-cluster-slurm fixed scripts. Stdlib only, 3.11+.

Five scripts share one SSH seam and one record shape (ADR 0010, spec #220):

`load_config`
    The owner-owned connection file -- `THETA_CLUSTER_CONFIG`, else
    `~/.config/theta/cluster.json` -- carrying `ssh_host` (an SSH config
    alias) and `runs_root` (an absolute path on the cluster). Read and
    checked before any connection: a bad file is exit 5, and nothing is sent.

`ssh_argv` / `ssh_run`
    The one way out: argv arrays, never a shell. The remote side receives
    ONE string this module builds from tokens through shlex.quote -- a simple
    command is a token list joined by spaces; the two compound commands join
    their token lists with the shell operators verbatim (the operator is the
    shell's, so it is never quoted). Data moves as tar streams on stdin and
    stdout, never in the command text.

`classify_exit`
    ssh's exit status to the contract: 255 is ssh's own failure (auth-
    flavored -> 5, anything else -> 2); any other non-zero status is the
    remote command's (3), with its stderr redacted and relayed.

`redact`
    Node names, the SSH host alias, and the runs root never reach stderr:
    all three are replaced before anything is relayed. Stdout carries
    run-relative paths only.

`read_record` / `finish_record`
    The `--record FILE` chain: the record on disk (when the file exists) is
    read before any connection, the script's fresh keys win over it, and the
    merged record is written back and printed -- so submit -> status ->
    fetch can share one file across three invocations.

The directive allow-list, the ceilings, and the regexes below are ported
from the compute gateway's command guard and Slurm wrappers
(gateway/theta_compute/guard.py, slurm.py), not imported: the skill ships as
its own tree and the gateway's copy stays with the deployments that run it.
Every shape check is a fullmatch, never a match -- under `match` a `$` anchor
also sits before a trailing newline (docs/agents/connector-scripts.md).

Exit codes -- the documented contract (see each script's docstring and SKILL.md):
  0  success; the answer is one JSON line on stdout
  1  usage error or refused precheck (nothing was sent)
  2  transport failure (ssh could not reach the cluster)
  3  remote command failure (Slurm or tar refused something)
  4  reserved
  5  credentials unusable (the connection file, or ssh's own auth refusal)
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import sys
from datetime import datetime, timezone
from math import ceil
from pathlib import Path, PurePosixPath
from typing import NoReturn

#: The backend name every job record carries as `gateway` (ADR 0010's P3):
#: theta-notebook's recorder and the dogfood auditor require a non-empty
#: string there, and the gateway path's own name is `theta-compute`.
GATEWAY = "hebmu-cluster-slurm"

#: The connection file: the environment override first, else the owner's.
CONFIG_ENV = "THETA_CLUSTER_CONFIG"
DEFAULT_CONFIG = "~/.config/theta/cluster.json"

EXIT_SUCCESS = 0
EXIT_USAGE = 1
EXIT_TRANSPORT = 2
EXIT_REMOTE = 3
EXIT_RESERVED = 4
EXIT_CREDENTIALS = 5

REDACTION = "[redacted]"

#: ssh's options: never prompt, bound the connect, and notice a dead peer.
SSH_OPTIONS = (
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=20",
    "-o",
    "ServerAliveInterval=10",
    "-o",
    "ServerAliveCountMax=3",
)

#: ssh exits 255 on an error of its own (its man page); anything else non-zero
#: is the remote command's status. Auth refusals name themselves.
SSH_FAILURE = 255
_AUTH_FLAVOR = re.compile(r"permission denied|publickey", re.IGNORECASE)

# --- The command guard, ported from gateway/theta_compute/guard.py ---

#: Slurm job ids: plain digits.
_JOB_ID = re.compile(r"\d+")

#: Run names: one run's identity and its directory name under the runs root.
#: No dots, no slashes -- nothing that could shape a path.
_RUN_NAME = re.compile(r"[A-Za-z0-9_-]{1,64}")

#: Directive values are written into the rendered script file: one token of
#: safe characters, nothing that could end an #SBATCH line early.
_DIRECTIVE_VALUE = re.compile(r"[A-Za-z0-9_.:+,%-]+")

#: The sbatch keys a submit may set: scheduler sizing only. job-name, output,
#: and error are forced by the renderer; every other key is refused.
SBATCH_KEYS = frozenset({"cpus-per-task", "gres", "mem", "ntasks", "partition", "time"})

#: gres: whole GPUs only, gpu:N.
_GRES = re.compile(r"gpu:(\d+)")

#: --mem: a size with an optional Slurm suffix (K, M, G, T, P -- powers of 1024).
_MEM = re.compile(r"(\d+)([KMGTP]?)(?:B)?", re.IGNORECASE)
_MEM_TO_MB = {"": 1.0, "K": 1 / 1024, "M": 1.0, "G": 1024.0, "T": 1024.0**2, "P": 1024.0**3}

#: --time: Slurm's compact forms -- minutes, minutes:seconds,
#: hours:minutes:seconds, each optionally under a days- prefix.
_WALLTIME = re.compile(r"(?:(\d+)-)?(\d+)(?::(\d+))?(?::(\d+))?")

#: Plain integer directive values (ntasks, cpus-per-task).
_COUNT = re.compile(r"\d+")

#: The ceilings the gateway read from its deploy env are constants here: the
#: allow-list lives in the researcher's checkout (ADR 0010), and the cluster's
#: own production defaults are the ones the gateway ran with. Plain literals,
#: so the suite's drift pin can read them without running this module --
#: gateway/theta_compute/config.py carries the same defaults, and the pin
#: holds the two homes equal.
DEFAULT_PARTITIONS = ("cpu",)
MAX_WALLTIME_SECONDS = 86400
MAX_MEM_MB = 65536
MAX_NTASKS = 16
MAX_CPUS_PER_TASK = 16
MAX_GPUS = 1

# --- Slurm answers, ported from gateway/theta_compute/slurm.py ---

#: squeue: job id, state, name, partition, time used, reason.
SQUEUE_FORMAT = "%i|%T|%j|%P|%M|%R"
#: sacct: raw job id, state, elapsed. sacct's --format separates fields with
#: commas (squeue's %-style takes pipes) -- probed on the cluster 2026-12-02;
#: --parsable2's output is pipe-delimited either way, which is what the parse
#: reads.
SACCT_FORMAT = "JobIDRaw,State,Elapsed"
#: How far back the accounting fallback looks: a job the queue no longer holds
#: answers from its finished row within this window; older reports UNKNOWN.
#: The relative form, probed on the cluster 2026-12-02.
SACCT_STARTTIME = "now-14days"

#: The marker between squeue's and sacct's answers in the one status stream.
SACCT_MARK = "SACCT-MARK"

#: squeue's not-in-the-queue answer for a well-formed id (every Slurm version
#: the cluster has run says exactly this).
_INVALID_JOB = re.compile(r"invalid job id", re.IGNORECASE)

#: sbatch's one-line submission answer.
_SUBMITTED = re.compile(r"Submitted batch job (\d+)")

#: fetch's safe-extraction ceilings: the stream's regular-file bytes and its
#: file count. Past either, the extraction aborts and names the member.
FETCH_MAX_BYTES = 536870912
FETCH_MAX_FILES = 2000

#: States under which squeue's %R is the allocated node list rather than a
#: reason -- dropped there, so a record never carries the field at all.
_NODE_LIST_STATES = frozenset({"RUNNING", "COMPLETING"})

#: A node name or node list in scheduler text (a number-suffixed node, or a
#: range such as cpu[2-4]) -- the token grammar of the eval leak sweep's
#: node-name class. No node name reaches a record, a relayed message, or a
#: transcript (the skill's leak rule).
NODE_LIST_RE = re.compile(r"\b(?:cpu|gpu)(?:\d+|\d*\[[0-9,\-]+\])(?![a-z0-9])")

#: What a node name or node list becomes.
NODE_REDACTION = "[node]"


def scrub_node_lists(text: str) -> str:
    """Node names and node lists replaced with [node]."""
    return NODE_LIST_RE.sub(NODE_REDACTION, text)


def submitted_job_id(stdout: bytes) -> str | None:
	"""The digits sbatch answered with, or None -- a submission answer without
	a job id is the scheduler declining the submission."""
	match = _SUBMITTED.search(stdout.decode("utf-8", "replace"))
	return match.group(1) if match else None


def is_unknown_job(stderr_text: str) -> bool:
	"""True when a failed squeue named the id invalid -- the not-in-the-queue
	answer for a well-formed id, never an error."""
	return bool(_INVALID_JOB.search(stderr_text))


class ScriptError(Exception):
    """A failure the script reported.

    `exit_code` is the script's documented contract code, so callers translate
    an exception directly into a process exit -- no re-classification at the top
    level. (Same idiom as the connector scripts' ApiError.)
    """

    def __init__(self, message: str, exit_code: int) -> None:
        super().__init__(message)
        self.exit_code = exit_code


def script_name() -> str:
    """The running script's file name, the prefix of every message."""
    return Path(sys.argv[0]).name if sys.argv and sys.argv[0] else "fixed script"


class Parser(argparse.ArgumentParser):
    """argparse exits 2 on usage errors, which the contract reserves for
    transport failures -- usage errors exit 1 uniformly, and the message
    carries the running script's name."""

    def error(self, message: str) -> NoReturn:
        self.print_usage(sys.stderr)
        sys.stderr.write(f"{script_name()}: error: {message}\n")
        raise SystemExit(EXIT_USAGE)


def require_python() -> None:
    """Refuse to run below 3.11, naming the versioned fallbacks."""
    if sys.version_info < (3, 11):
        version = ".".join(str(part) for part in sys.version_info[:3])
        fail(
            f"Python 3.11+ required (this interpreter is {version}); "
            "retry with python3.13, python3.12, or python3.11",
            code=EXIT_USAGE,
        )


def emit(payload: object) -> None:
    """Write `payload` as one UTF-8 JSON line to stdout -- the whole stdout."""
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")


def fail(message: str, code: int) -> NoReturn:
    """Write `message` to stderr, prefixed by the script's name, and exit.

    `code` is a contract code; the raise is SystemExit, so `finally` blocks
    along the way still run and nothing after the call executes.
    """
    sys.stderr.write(f"{script_name()}: {message}\n")
    raise SystemExit(code)


def today_utc() -> str:
    """The day the answer was observed, as YYYY-MM-DD in UTC."""
    return datetime.now(timezone.utc).date().isoformat()


def last_line(text: str, limit: int = 300) -> str:
    """The last non-empty line of a relayed text, bounded -- Slurm and ssh
    put the cause last, and a wall of stderr helps nobody."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1][:limit] if lines else "no stderr"


# --- Shapes, ported from the command guard ---


def parse_run_name(raw: str) -> str:
    """Accept one run name or refuse it: 1-64 of letters, digits, '-' and '_'."""
    if not _RUN_NAME.fullmatch(raw):
        fail(
            f"--run-name must be 1-64 characters of letters, digits, '-' and '_' "
            f"(it names the run directory on the cluster), got {raw!r}",
            EXIT_USAGE,
        )
    return raw


def parse_job_id(raw: str) -> str:
    """Accept a plain-digits Slurm job id or refuse it."""
    if not _JOB_ID.fullmatch(raw):
        fail(f"--job-id must be a string of digits (a Slurm job id), got {raw!r}", EXIT_USAGE)
    return raw


def parse_walltime(raw: str) -> int:
    """Parse a Slurm time value to seconds, or refuse it."""
    match = _WALLTIME.fullmatch(raw)
    if match is None:
        fail(
            f"--time {raw!r}: expected Slurm's minutes, minutes:seconds, "
            "hours:minutes:seconds, or a days- prefix form",
            EXIT_USAGE,
        )
    days, first, second, third = match.groups()
    if days is not None:
        hours, minutes, seconds = int(first), int(second or 0), int(third or 0)
    elif third is not None:
        hours, minutes, seconds = int(first), int(second), int(third)
    elif second is not None:
        hours, minutes, seconds = 0, int(first), int(second)
    else:
        hours, minutes, seconds = 0, int(first), 0
    if minutes > 59 or seconds > 59:
        fail(f"--time {raw!r}: minutes and seconds stay under 60", EXIT_USAGE)
    return ((int(days or 0) * 24 + hours) * 60 + minutes) * 60 + seconds


def parse_mem_mb(raw: str) -> int:
    """Parse a Slurm --mem value to megabytes, or refuse it."""
    match = _MEM.fullmatch(raw)
    if match is None:
        fail(f"--mem {raw!r}: expected a size like 4096M or 64G", EXIT_USAGE)
    count = int(match.group(1))
    if count == 0:
        fail(f"--mem {raw!r}: zero would mean 'the node's whole memory' -- name a size", EXIT_USAGE)
    return ceil(count * _MEM_TO_MB[match.group(2).upper()])


def _within(raw: str, ceiling: int) -> bool:
    return _COUNT.fullmatch(raw) is not None and 1 <= int(raw) <= ceiling


def format_walltime(total: int) -> str:
    """Seconds as HH:MM:SS, hours unbounded -- the ceiling reads 24:00:00."""
    hours, seconds = divmod(total, 3600)
    minutes, seconds = divmod(seconds, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}"


def check_directives(raw: dict[str, str]) -> dict[str, str]:
    """Check a submit's directives against the allow-list and the ceilings;
    return them ready to render. The keys are the flags (`--partition` names
    the directive `partition`), so every refusal names the flag."""
    refused = sorted(set(raw) - SBATCH_KEYS)
    if refused:
        fail(
            f"directive keys refused: {', '.join(refused)} -- the allow-list is "
            f"{', '.join(sorted(SBATCH_KEYS))}; job-name, output, and error are "
            "forced by the renderer",
            EXIT_USAGE,
        )
    checked: dict[str, str] = {}
    for key, value in raw.items():
        if not _DIRECTIVE_VALUE.fullmatch(value):
            fail(f"--{key} {value!r}: the value carries characters a script line must not", EXIT_USAGE)
        checked[key] = value
    if "partition" in checked and checked["partition"] not in DEFAULT_PARTITIONS:
        allowed = ", ".join(DEFAULT_PARTITIONS)
        fail(f"--partition {checked['partition']!r} is not allowed here (allowed: {allowed})", EXIT_USAGE)
    if "time" in checked and parse_walltime(checked["time"]) > MAX_WALLTIME_SECONDS:
        fail(
            f"--time {checked['time']!r} is over the ceiling -- at most {format_walltime(MAX_WALLTIME_SECONDS)}",
            EXIT_USAGE,
        )
    if "mem" in checked and parse_mem_mb(checked["mem"]) > MAX_MEM_MB:
        fail(f"--mem {checked['mem']} is over the ceiling -- at most {MAX_MEM_MB} MB", EXIT_USAGE)
    if "ntasks" in checked and not _within(checked["ntasks"], MAX_NTASKS):
        fail(f"--ntasks {checked['ntasks']!r} is over the ceiling -- at most {MAX_NTASKS}", EXIT_USAGE)
    if "cpus-per-task" in checked and not _within(checked["cpus-per-task"], MAX_CPUS_PER_TASK):
        fail(
            f"--cpus-per-task {checked['cpus-per-task']!r} is over the ceiling -- at most {MAX_CPUS_PER_TASK}",
            EXIT_USAGE,
        )
    if "gres" in checked:
        match = _GRES.fullmatch(checked["gres"])
        if match is None or not 1 <= int(match.group(1)) <= MAX_GPUS:
            fail(
                f"--gres {checked['gres']!r} is not allowed -- whole GPUs only, gpu:N with N at most {MAX_GPUS}",
                EXIT_USAGE,
            )
    return checked


# --- Local prechecks, all before any connection ---


def read_regular_file(path: str, flag: str) -> bytes:
    """The bytes of an existing regular file, or a usage error naming the flag."""
    file = Path(path)
    if not file.is_file():
        fail(f"{flag} {file} is not an existing regular file; nothing was sent", EXIT_USAGE)
    try:
        return file.read_bytes()
    except OSError as error:
        fail(f"{flag} {file} cannot be read ({error.strerror or error}); nothing was sent", EXIT_USAGE)


def refuse_sbatch_lines(path: str, flag: str) -> bytes:
    """The file's bytes, after refusing any line whose stripped form starts
    with #SBATCH: the renderer owns the directives, so a body that smuggles
    its own would put unguarded keys into the script sbatch runs. Checked
    before any connection; the refusal names the file and the line."""
    data = read_regular_file(path, flag)
    for number, line in enumerate(data.split(b"\n"), start=1):
        if line.strip().startswith(b"#SBATCH"):
            fail(
                f"{flag} {path} carries a #SBATCH line (line {number}); the renderer "
                "writes the directives from the flags -- take the line out of the "
                "job body. Nothing was sent",
                EXIT_USAGE,
            )
    return data


def build_tar(entries: list[tuple[str, bytes]]) -> bytes:
    """A plain (uncompressed) tar stream of (arcname, bytes) pairs, flat.

    tarfile is imported here, not at the top: `--help` must not pay for it.
    Every member carries mtime 0 and mode 0644, so the same inputs always
    stage the same stream.
    """
    import io
    import tarfile

    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as tar:
        for name, data in entries:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            info.mtime = 0
            tar.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


# --- The connection file ---


def config_path() -> Path:
    """The connection file: THETA_CLUSTER_CONFIG, else ~/.config/theta/cluster.json."""
    return Path(os.environ.get(CONFIG_ENV) or DEFAULT_CONFIG).expanduser()


def load_config() -> dict[str, str]:
    """Read and check the owner-owned connection file; exit 5 on any defect,
    naming the file and saying nothing was sent."""
    path = config_path()
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as error:
        fail(
            f"connection file {path} cannot be read ({error.strerror or error}); nothing "
            f"was sent -- create it as JSON with ssh_host and runs_root, or point "
            f"{CONFIG_ENV} at it",
            EXIT_CREDENTIALS,
        )
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as error:
        fail(
            f"connection file {path} is not valid JSON (line {error.lineno}: {error.msg}); "
            "nothing was sent",
            EXIT_CREDENTIALS,
        )
    if not isinstance(payload, dict):
        fail(f"connection file {path} must hold a JSON object; nothing was sent", EXIT_CREDENTIALS)
    ssh_host = payload.get("ssh_host")
    if not isinstance(ssh_host, str) or not ssh_host.strip() or ssh_host.strip().startswith("-"):
        fail(
            f"connection file {path}: 'ssh_host' must be a non-empty SSH config alias, "
            "not an option; nothing was sent",
            EXIT_CREDENTIALS,
        )
    runs_root = payload.get("runs_root")
    if (
        not isinstance(runs_root, str)
        or not runs_root.startswith("/")
        or runs_root.strip() != runs_root
        or ".." in PurePosixPath(runs_root).parts
        or str(PurePosixPath(runs_root)) == "/"
    ):
        fail(
            f"connection file {path}: 'runs_root' must be an absolute directory path on "
            "the cluster, below the root; nothing was sent",
            EXIT_CREDENTIALS,
        )
    return {"ssh_host": ssh_host.strip(), "runs_root": str(PurePosixPath(runs_root))}


# --- The SSH seam ---


def run_dir(config: dict[str, str], run_name: str) -> str:
    """One run's directory under the runs root, as the cluster names it."""
    parse_run_name(run_name)
    return f"{config['runs_root']}/{run_name}"


def quote_tokens(tokens: list[str]) -> str:
    """One remote command string from a token list: each token shlex-quoted,
    joined by single spaces."""
    return " ".join(shlex.quote(token) for token in tokens)


def compound(left: list[str], operator: str, right: list[str]) -> str:
    """Two token lists joined by a shell operator, verbatim: `cd X && sbatch Y`
    or `A ; B`. The operator is the shell's -- quoting it would turn it into
    an argument -- so only the tokens are quoted."""
    return f"{quote_tokens(left)} {operator} {quote_tokens(right)}"


def ssh_argv(config: dict[str, str], remote_command: str) -> list[str]:
    """ssh's argv: the fixed options, the host alias, ONE remote command."""
    return ["ssh", *SSH_OPTIONS, config["ssh_host"], remote_command]


def redact(text: str, config: dict[str, str]) -> str:
    """Node names, the SSH host alias, and the runs root replaced."""
    for secret in (config.get("ssh_host"), config.get("runs_root")):
        if secret:
            text = text.replace(secret, REDACTION)
    return scrub_node_lists(text)


def relay_stderr(raw: bytes, config: dict[str, str]) -> str:
    """ssh's stderr decoded and redacted, ready to relay."""
    return redact(raw.decode("utf-8", "replace"), config)


def ssh_run(config: dict[str, str], remote_command: str, stdin: bytes | None = None):
    """Run one remote command over ssh; return (returncode, stdout, stderr).

    stderr comes back decoded and redacted; classify_exit turns the status
    into the contract. subprocess is imported here, not at the top: `--help`
    must not pay for it.
    """
    import subprocess

    try:
        done = subprocess.run(
            ssh_argv(config, remote_command),
            input=stdin,
            stdin=None if stdin is not None else subprocess.DEVNULL,
            capture_output=True,
            check=False,
        )
    except FileNotFoundError:
        fail(
            "ssh was not found on PATH; the fixed scripts reach the cluster through ssh",
            EXIT_TRANSPORT,
        )
    return done.returncode, done.stdout, relay_stderr(done.stderr, config)


def classify_exit(returncode: int, stderr_text: str, what: str) -> None:
    """Raise the contract error for a non-zero ssh status; return otherwise.

    `stderr_text` is already redacted. 255 is ssh's own failure: an
    auth-flavored message is a credentials verdict (5), anything else a
    transport failure (2). Any other non-zero status is the remote command's
    (3), with its last stderr line relayed.
    """
    if returncode == 0:
        return
    if returncode == SSH_FAILURE:
        if _AUTH_FLAVOR.search(stderr_text):
            fail(
                f"{what}: ssh refused the identity ({last_line(stderr_text)}); check the "
                "SSH config alias, the key, and ssh-agent -- nothing ran on the cluster",
                EXIT_CREDENTIALS,
            )
        fail(
            f"{what}: ssh could not reach the cluster ({last_line(stderr_text)}); check "
            "the connection, then retry once",
            EXIT_TRANSPORT,
        )
    fail(
        f"{what}: the remote command failed (status {returncode}): {last_line(stderr_text)}",
        EXIT_REMOTE,
    )


# --- The --record chain ---


def record_precheck(path: str | None) -> dict | None:
    """`--record FILE` read before any connection: the record to merge into
    (None when the file does not exist yet -- the chain's first link). The
    file's directory must exist, so the write-back cannot fail after the
    cluster already acted."""
    if path is None:
        return None
    file = Path(path)
    if not file.parent.is_dir():
        fail(f"--record {file}: the directory does not exist; nothing was sent", EXIT_USAGE)
    if not file.exists():
        return None
    try:
        text = file.read_text(encoding="utf-8")
    except OSError as error:
        fail(f"--record {file} cannot be read ({error.strerror or error}); nothing was sent", EXIT_USAGE)
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as error:
        fail(f"--record {file} is not valid JSON (line {error.lineno}: {error.msg}); nothing was sent", EXIT_USAGE)
    if not isinstance(payload, dict):
        fail(f"--record {file} must hold a JSON object; nothing was sent", EXIT_USAGE)
    return payload


def finish_record(path: str | None, existing: dict | None, fresh: dict) -> dict:
    """The merged record (the fresh keys win), written back to `--record`
    when one was given, and returned for stdout. A failed write is exit 1
    and says so -- stdout then is the only copy."""
    merged = {**(existing or {}), **fresh}
    if path is not None:
        try:
            Path(path).write_text(json.dumps(merged, ensure_ascii=False) + "\n", encoding="utf-8")
        except OSError as error:
            fail(
                f"--record {path} cannot be written ({error.strerror or error}); the record "
                "is on stdout only",
                EXIT_USAGE,
            )
    return merged
