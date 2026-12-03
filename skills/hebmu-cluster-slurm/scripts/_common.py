#!/usr/bin/env python3
"""Shared layer for the hebmu-cluster-slurm fixed scripts. Stdlib only, 3.11+.

The directive allow-list, the ceilings, and the regexes are ported from the
compute gateway's command guard and Slurm wrappers
(github.com/hugolld/theta-compute, theta_compute/guard.py and slurm.py)
rather than imported: the skill ships as its own tree, without the
gateway. Every shape check is a
fullmatch -- under `match`, a `$` anchor also sits before a trailing newline.

Exit codes -- the documented contract (see each script's docstring and SKILL.md):
  0  success; the answer is one JSON line on stdout
  1  usage error or refused precheck (nothing was sent)
  2  transport failure (ssh could not reach the cluster)
  3  remote command failure (Slurm or tar refused something)
  4  reserved
  5  credentials unusable (the connection config file, or ssh's own auth refusal)
"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import shlex
import sys
from datetime import datetime, timezone
from math import ceil
from pathlib import Path, PurePosixPath
from typing import NoReturn

#: The backend name every job record carries as `gateway`: theta-notebook's
#: recorder and the dogfood auditor require a non-empty string there.
GATEWAY = "hebmu-cluster-slurm"

#: Every key the fixed scripts write into a job record. A record is one
#: job's: when an answer names another job (SUBJECT_KEYS), none of them
#: carries over, and only keys the researcher added survive. A key a script
#: starts writing joins this set in the same change -- the boundary suite
#: pins every emitted key a member, because a key outside it survives the
#: reset.
RECORD_KEYS = frozenset(
    {
        "gateway",
        "job_id",
        "run_name",
        "template",
        "arguments_digest",
        "observed",
        "state",
        "elapsed",
        "partition",
        "reason",
        "artifacts",
        "cancel",
    }
)

#: One status answer, as a unit: a later answer replaces the whole earlier
#: one, so a reason that described a pending job never outlives it.
OBSERVATION_KEYS = ("state", "partition", "elapsed", "reason")

#: What an answer names its job by: Slurm's job id, or the run directory the
#: job was submitted from. An answer carries the ones its script knows --
#: fetch names a run and never a job id.
SUBJECT_KEYS = ("job_id", "run_name")

#: The connection config file's two spellings. The eval leak sweep resolves the
#: same file to learn its private values; the suite pins the two equal.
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

_JOB_ID = re.compile(r"\d+")

#: A run name is a directory name under the runs root: no dots or slashes,
#: so it cannot shape a path.
_RUN_NAME = re.compile(r"[A-Za-z0-9_-]{1,64}")

#: Directive values are written into the rendered script file: one token of
#: safe characters, nothing that could end an #SBATCH line early.
_DIRECTIVE_VALUE = re.compile(r"[A-Za-z0-9_.:+,%-]+")

#: The sbatch keys a submit may set: scheduler sizing only.
SBATCH_KEYS = frozenset({"cpus-per-task", "gres", "mem", "ntasks", "partition", "time"})

_GRES = re.compile(r"gpu:(\d+)")

#: --mem: a size with an optional Slurm suffix (K, M, G, T, P -- powers of 1024).
_MEM = re.compile(r"(\d+)([KMGTP]?)(?:B)?", re.IGNORECASE)
_MEM_TO_MB = {"": 1.0, "K": 1 / 1024, "M": 1.0, "G": 1024.0, "T": 1024.0**2, "P": 1024.0**3}

#: --time: Slurm's compact forms -- minutes, minutes:seconds,
#: hours:minutes:seconds, each optionally under a days- prefix.
_WALLTIME = re.compile(r"(?:(\d+)-)?(\d+)(?::(\d+))?(?::(\d+))?")

#: The gateway's deploy-time ceilings, as constants, ported from its
#: config.py (github.com/hugolld/theta-compute); parity is an owner check
#: at re-port time -- no test reads both sources.
DEFAULT_PARTITIONS = ("cpu",)
MAX_WALLTIME_SECONDS = 86400
MAX_MEM_MB = 65536
MAX_NTASKS = 16
MAX_CPUS_PER_TASK = 16
MAX_GPUS = 1

#: squeue: job id, state, name, partition, time used, reason.
SQUEUE_FORMAT = "%i|%T|%j|%P|%M|%R"
#: sacct: raw job id, state, elapsed. sacct's --format separates fields with
#: commas (squeue's %-style takes pipes) -- probed on the cluster 2026-12-02;
#: --parsable2's output is pipe-delimited either way, which is what the parse
#: reads.
SACCT_FORMAT = "JobIDRaw,State,Elapsed"
#: The accounting fallback's lookback, in the relative form probed on the
#: cluster 2026-12-02: a job the queue no longer holds answers from its
#: finished row within this window, older ones report UNKNOWN.
SACCT_STARTTIME = "now-14days"

SACCT_MARK = "SACCT-MARK"

#: squeue's not-in-the-queue answer for a well-formed id -- the wording every
#: Slurm version the cluster has run used.
_INVALID_JOB = re.compile(r"invalid job id", re.IGNORECASE)

#: sbatch's one-line submission answer.
_SUBMITTED = re.compile(r"Submitted batch job (\d+)")

FETCH_MAX_BYTES = 536870912
FETCH_MAX_FILES = 2000

#: States under which squeue's %R is the allocated node list, not a reason.
NODE_LIST_STATES = frozenset({"RUNNING", "COMPLETING"})

#: A node name or node list in scheduler text: a number-suffixed node, or a
#: bracketed range.
NODE_LIST_RE = re.compile(r"\b(?:cpu|gpu)(?:\d+|\d*\[[0-9,\-]+\])(?![a-z0-9])")

NODE_REDACTION = "[node]"


def scrub_node_lists(text: str) -> str:
    """Node names and node lists replaced with [node]."""
    return NODE_LIST_RE.sub(NODE_REDACTION, text)


def submitted_job_id(stdout: bytes) -> str | None:
    """The digits of sbatch's `Submitted batch job N` answer, or None."""
    match = _SUBMITTED.search(stdout.decode("utf-8", "replace"))
    return match.group(1) if match else None


def is_unknown_job(stderr_text: str) -> bool:
    """True when a failed squeue named the id invalid: the not-in-the-queue answer."""
    return bool(_INVALID_JOB.search(stderr_text))


def script_name() -> str:
    return Path(sys.argv[0]).name if sys.argv and sys.argv[0] else "fixed script"


class Parser(argparse.ArgumentParser):
    """argparse exits 2 on a usage error, a code the contract reserves for
    transport failures: usage errors exit 1 here, and the message carries
    the running script's name."""

    def error(self, message: str) -> NoReturn:
        self.print_usage(sys.stderr)
        sys.stderr.write(f"{script_name()}: error: {message}\n")
        raise SystemExit(EXIT_USAGE)


def require_python() -> None:
    if sys.version_info < (3, 11):
        version = ".".join(str(part) for part in sys.version_info[:3])
        fail(
            f"Python 3.11+ required (this interpreter is {version}); "
            "retry with python3.13, python3.12, or python3.11",
            code=EXIT_USAGE,
        )


def emit(payload: object) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")


def fail(message: str, code: int) -> NoReturn:
    sys.stderr.write(f"{script_name()}: {message}\n")
    raise SystemExit(code)


def today_utc() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def last_line(text: str, limit: int = 300) -> str:
    """The last non-empty line of a relayed text, bounded -- Slurm and ssh
    put the cause last."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1][:limit] if lines else "no stderr"


def parse_run_name(raw: str) -> str:
    if not _RUN_NAME.fullmatch(raw):
        fail(
            f"--run-name must be 1-64 characters of letters, digits, '-' and '_' "
            f"(it names the run directory on the cluster), got {raw!r}",
            EXIT_USAGE,
        )
    return raw


def parse_job_id(raw: str) -> str:
    if not _JOB_ID.fullmatch(raw):
        fail(f"--job-id must be a string of digits (a Slurm job id), got {raw!r}", EXIT_USAGE)
    return raw


def parse_walltime(raw: str) -> int:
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
    match = _MEM.fullmatch(raw)
    if match is None:
        fail(f"--mem {raw!r}: expected a size like 4096M or 64G", EXIT_USAGE)
    count = int(match.group(1))
    if count == 0:
        fail(f"--mem {raw!r}: zero would mean 'the node's whole memory' -- name a size", EXIT_USAGE)
    return ceil(count * _MEM_TO_MB[match.group(2).upper()])


def format_walltime(total: int) -> str:
    """Seconds as HH:MM:SS, hours unbounded -- the ceiling reads 24:00:00."""
    hours, seconds = divmod(total, 3600)
    minutes, seconds = divmod(seconds, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}"


def check_directives(raw: dict[str, str]) -> dict[str, str]:
    """Refuse any directive outside the allow-list or its ceilings; the keys
    are the flags, so every refusal names the flag."""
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
    for key, ceiling in (("ntasks", MAX_NTASKS), ("cpus-per-task", MAX_CPUS_PER_TASK)):
        if key not in checked:
            continue
        value = checked[key]
        if not value.isdigit():
            fail(f"--{key} must be a whole number (at most {ceiling}), got {value!r}", EXIT_USAGE)
        if not 1 <= int(value) <= ceiling:
            fail(f"--{key} {value!r} is over the ceiling -- at most {ceiling}", EXIT_USAGE)
    if "gres" in checked:
        match = _GRES.fullmatch(checked["gres"])
        if match is None or not 1 <= int(match.group(1)) <= MAX_GPUS:
            fail(
                f"--gres {checked['gres']!r} is not allowed -- whole GPUs only, gpu:N with N at most {MAX_GPUS}",
                EXIT_USAGE,
            )
    return checked


def read_regular_file(path: str, flag: str) -> bytes:
    file = Path(path)
    if not file.is_file():
        fail(f"{flag} {file} is not an existing regular file; nothing was sent", EXIT_USAGE)
    try:
        return file.read_bytes()
    except OSError as error:
        fail(f"{flag} {file} cannot be read ({error.strerror or error}); nothing was sent", EXIT_USAGE)


def refuse_sbatch_lines(path: str, flag: str) -> bytes:
    """The file's bytes, or a usage error on any line whose stripped form
    starts with #SBATCH: the renderer owns the directives, so a smuggled one
    would bypass the allow-list."""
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
    """A plain tar stream of (arcname, bytes) pairs. Every member carries
    mtime 0 and mode 0644, so the same inputs always stage the same stream.
    tarfile is imported here: `--help` must not pay for it.
    """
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


def config_path() -> Path:
    return Path(os.environ.get(CONFIG_ENV) or DEFAULT_CONFIG).expanduser()


def load_config() -> dict[str, str]:
    """Read and check the connection config file; exit 5 on any defect."""
    path = config_path()
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as error:
        fail(
            f"connection config file {path} cannot be read ({error.strerror or error}); nothing "
            f"was sent -- create it as JSON with ssh_host and runs_root, or point "
            f"{CONFIG_ENV} at it",
            EXIT_CREDENTIALS,
        )
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as error:
        fail(
            f"connection config file {path} is not valid JSON (line {error.lineno}: {error.msg}); "
            "nothing was sent",
            EXIT_CREDENTIALS,
        )
    if not isinstance(payload, dict):
        fail(f"connection config file {path} must hold a JSON object; nothing was sent", EXIT_CREDENTIALS)
    ssh_host = payload.get("ssh_host")
    if not isinstance(ssh_host, str) or not ssh_host.strip() or ssh_host.strip().startswith("-"):
        fail(
            f"connection config file {path}: 'ssh_host' must be a non-empty SSH config alias, "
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
            f"connection config file {path}: 'runs_root' must be an absolute directory path on "
            "the cluster, below the root; nothing was sent",
            EXIT_CREDENTIALS,
        )
    return {"ssh_host": ssh_host.strip(), "runs_root": str(PurePosixPath(runs_root))}


def run_dir(config: dict[str, str], run_name: str) -> str:
    """The run's directory under the runs root. The name is checked again
    here: this is where a user-supplied name becomes a remote path, so the
    check holds for any caller."""
    parse_run_name(run_name)
    return f"{config['runs_root']}/{run_name}"


def quote_tokens(tokens: list[str]) -> str:
    return " ".join(shlex.quote(token) for token in tokens)


def compound(*steps: list[str], operator: str = "&&") -> str:
    """Token lists joined by one shell operator -- the operator stays
    unquoted: it is the shell's, not data. A script's remote work rides one
    connection as one compound command: the bastion resets hosts that open
    several SSH sessions within a few seconds, so one step is one session."""
    return f" {operator} ".join(quote_tokens(step) for step in steps)


def ssh_argv(config: dict[str, str], remote_command: str) -> list[str]:
    return ["ssh", *SSH_OPTIONS, config["ssh_host"], remote_command]


def ssh_identity(config: dict[str, str]) -> tuple[str, str]:
    """(login name, resolved host) as ssh's own diagnostics name them: its
    messages carry `user@host` and `host port N`, never the alias, so a
    relayed ssh failure would otherwise print the account and the address
    behind the alias. Read from `ssh -G`, which resolves the configuration
    without a connection. Empty strings when it answers nothing."""
    import subprocess

    try:
        done = subprocess.run(
            ["ssh", "-G", config["ssh_host"]],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            check=False,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return "", ""
    values = {"user": "", "hostname": ""}
    for line in done.stdout.decode("utf-8", "replace").splitlines():
        key, _, value = line.partition(" ")
        if key in values and value.strip():
            values[key] = value.strip()
    return values["user"], values["hostname"]


def redact(text: str, config: dict[str, str], identity: tuple[str, str]) -> str:
    """The private connection facts replaced, then node names scrubbed --
    secrets longest first, so one sitting inside another (the account inside
    the runs root) is replaced whole, never half. `identity` is
    ssh_identity()'s answer, always passed: an empty login name or host
    redacts nothing of that kind. The login name goes only where ssh writes
    it, as the `user@` of an identity: a login name that happens to be a
    common word leaves the rest of a message alone."""
    user, host = identity
    if user:
        text = re.sub(rf"(?<![\w.-]){re.escape(user)}@", f"{REDACTION}@", text)
    secrets = [secret for secret in (host, config.get("ssh_host"), config.get("runs_root")) if secret]
    for secret in sorted(secrets, key=len, reverse=True):
        text = text.replace(secret, REDACTION)
    return scrub_node_lists(text)


def relay_stderr(raw: bytes, config: dict[str, str]) -> str:
    """ssh's stderr, redacted. The identity is resolved here and only here:
    `ssh -G` costs a process, a clean connection has nothing to redact, and
    it opens no connection -- the bastion never sees it, so a script still
    makes one."""
    if not raw:
        return ""
    return redact(raw.decode("utf-8", "replace"), config, ssh_identity(config))


def ssh_missing() -> NoReturn:
    """ssh was not found on PATH: a transport failure, and nothing was sent."""
    fail(
        "ssh was not found on PATH; the fixed scripts reach the cluster through ssh",
        EXIT_TRANSPORT,
    )


def ssh_run(config: dict[str, str], remote_command: str, stdin: bytes | None = None):
    """Run one remote command over ssh: (returncode, stdout bytes, stderr
    text redacted). subprocess is imported here: `--help` must not pay for
    it."""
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
        ssh_missing()
    return done.returncode, done.stdout, relay_stderr(done.stderr, config)


def classify_exit(returncode: int, stderr_text: str, what: str) -> None:
    """Fail with the contract code for a non-zero ssh status. `stderr_text`
    is already redacted. 255 is ssh's own failure: auth-flavored is a
    credentials verdict (5), anything else a transport failure (2); any other
    status is the remote command's (3), its last stderr line relayed."""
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


def record_precheck(path: str | None) -> dict | None:
    """`--record FILE` read before any connection: None without the flag or
    while the file does not exist yet. The directory must already exist and
    the record must be writable, so a write-back that cannot land refuses
    while nothing was sent."""
    if path is None:
        return None
    file = Path(path)
    if not file.parent.is_dir():
        fail(f"--record {file}: the directory does not exist; nothing was sent", EXIT_USAGE)
    if not os.access(file if file.exists() else file.parent, os.W_OK):
        fail(f"--record {file} is not writable; nothing was sent", EXIT_USAGE)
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


def _subject_text(value: object) -> str | None:
    """A subject key's value in the one form finish_record compares, or
    None when it names nothing. Text is stripped, and empty text names
    nothing. A JSON number names its job the way the scripts spell a job
    id, as whole digits, so 1871001 and 1871001.0 are one job. Anything
    else compares by its text, which never equals a job the scripts
    named."""
    if value is None or value == "":
        return None
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip() or None


def finish_record(
    path: str | None, existing: dict | None, fresh: dict, replaces: tuple[str, ...] = ()
) -> int:
    """The job record's last step, and the script's exit code: the fresh
    keys merged over the existing record, written back to `--record` when
    one was given, and printed -- printed whatever the write did. The
    cluster already acted, so stdout never loses the job id to a local
    failure, and the exit stays 0: a non-zero code would read as 'nothing
    was sent' and invite a second submit. A failed write is named on
    stderr.

    The merge is one job's: a record is for one job, so an answer naming
    another -- another `job_id`, or a fetch for another `run_name` --
    starts the job's keys over. The old job's state and artifacts never
    pass for the new one's. Both sides are read through
    _subject_text(), so a job id another hand spelled as a JSON number
    or padded with whitespace is still the same job: a false reset would
    drop the template and the argument digest, which no later script
    answers. `replaces` names keys the caller answers as a unit
    (OBSERVATION_KEYS for status): they are dropped from the existing
    record first, so a key this answer left out does not survive from an
    earlier one."""
    base = dict(existing or {})
    renamed = any(
        old is not None and new is not None and old != new
        for old, new in ((_subject_text(base.get(key)), _subject_text(fresh.get(key))) for key in SUBJECT_KEYS)
    )
    if renamed:
        base = {key: value for key, value in base.items() if key not in RECORD_KEYS}
    for key in replaces:
        base.pop(key, None)
    merged = {**base, **fresh}
    if path is not None:
        try:
            Path(path).write_text(json.dumps(merged, ensure_ascii=False) + "\n", encoding="utf-8")
        except OSError as error:
            sys.stderr.write(
                f"{script_name()}: --record {path} cannot be written ({error.strerror or error}); "
                "the record is on stdout only\n"
            )
    emit(merged)
    return EXIT_SUCCESS
