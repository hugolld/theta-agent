#!/usr/bin/env python3
"""Fetch a run directory's artifacts from the cluster, over ssh.

The lifecycle's harvest step: ONE ssh call streams
`tar -c -f - -C <runs_root>/<run_name> .` back, and the stream is extracted
locally under safe rules -- regular files and directories only, relative
paths, no "..", no symlinks, no links, no devices, at most 2000 files and
512 MiB of file bytes (plus archive overhead) -- and any violation aborts
the extraction naming the member, before its bytes are written. A refused
stream leaves what was already written in place: remove --out and start
over. The stream is held in memory, bounded by that ceiling; a run
directory past it does not fetch -- clean the run directory or move the big
artifacts out of band.

The answer's manifest carries paths and sizes, never contents -- the same
shape `theta-notebook`'s recorder validates on a job record's `artifacts`.

Exit codes -- the documented contract (see SKILL.md):
  0  success; the record is one JSON object on stdout
  1  usage error or refused precheck (nothing was sent)
  2  transport failure (ssh could not reach the cluster)
  3  remote command failure (Slurm or tar refused something, or the stream
     broke the safe-extraction rules)
  4  reserved
  5  credentials unusable (the connection file, or ssh's own auth refusal)

Usage:
  python3 fetch.py --run-name NAME --out DIR [--record FILE]

Output: {"gateway": "hebmu-cluster-slurm", "run_name": NAME, "observed":
<YYYY-MM-DD UTC>, "artifacts": {"run_name": NAME, "total_bytes": N,
"files": [{"path": <run-relative>, "size": N}...]}} -- files sorted by
path. With --record, the record on disk (when the file exists) is merged
under the fresh keys -- they win -- written back, and the merged record is
printed; without it, the fresh record only.
"""

from __future__ import annotations

import sys
from pathlib import Path, PurePosixPath

sys.path.insert(0, str(Path(__file__).resolve().parent))
# Keep the checkout pure: importing _common would otherwise drop a __pycache__
# directory into the skill tree, which ships in the package and dirties the
# git-status proofs the dogfood gate runs on.
sys.dont_write_bytecode = True

from _common import (  # noqa: E402
    EXIT_REMOTE,
    EXIT_SUCCESS,
    EXIT_TRANSPORT,
    EXIT_USAGE,
    FETCH_MAX_BYTES,
    FETCH_MAX_FILES,
    GATEWAY,
    Parser,
    classify_exit,
    emit,
    fail,
    finish_record,
    load_config,
    parse_run_name,
    quote_tokens,
    record_precheck,
    relay_stderr,
    require_python,
    run_dir,
    ssh_argv,
    today_utc,
)

CHUNK = 1 << 20

#: Read headroom over FETCH_MAX_BYTES for archive overhead (headers, pax
#: records, padding) -- the extraction's own ceilings stay exact.
STREAM_SLACK = 8 << 20


class TarRefused(Exception):
    """One archive member broke the safe-extraction rules."""


class StreamTooBig(Exception):
    """The whole stream blew the bounded read (ceiling plus overhead)."""


def build_parser() -> Parser:
    parser = Parser(
        prog="fetch.py",
        description="Fetch a run directory's artifacts from the cluster over ssh "
        "with safe local extraction, and print the manifest the job record carries.",
    )
    parser.add_argument("--run-name", required=True, help="the run's name (1-64 of letters, digits, '-' and '_'); names its run directory")
    parser.add_argument("--out", required=True, help="the local directory to extract into (new, or empty)")
    parser.add_argument("--record", help="the job-record file to merge into (new keys win; written back and printed)")
    return parser


def read_stream(pipe) -> bytes:
    """The whole stdout, bounded: past the ceiling plus its overhead slack
    the stream is refused, and the read end closes so ssh's next write
    fails instead of piling bytes into memory."""
    import io  # lazy: --help must not pay for it

    limit = FETCH_MAX_BYTES + STREAM_SLACK
    buffer = io.BytesIO()
    while True:
        chunk = pipe.read(CHUNK)
        if not chunk:
            break
        buffer.write(chunk)
        if buffer.tell() > limit:
            pipe.close()
            raise StreamTooBig(limit)
    return buffer.getvalue()


def extract_stream(stream: bytes, out: Path, run_name: str) -> dict:
    """Safe local extraction: the answer's manifest, or a named refusal.

    Regular files and directories only; relative paths without '..'; no
    symlinks, no links, no devices; the byte and file ceilings from the
    module contract. `--out` is created on the first member, so a refused
    stream never leaves an empty directory behind.
    """
    import io  # lazy: --help must not pay for it
    import tarfile  # lazy: --help must not pay for it

    files: list[dict] = []
    total = 0
    count = 0
    created = False
    tar = tarfile.open(fileobj=io.BytesIO(stream), mode="r:")
    for member in tar:
        name = member.name
        pure = PurePosixPath(name)
        if pure.is_absolute():
            raise TarRefused(f"member {name!r} is an absolute path")
        if "\x00" in name:
            raise TarRefused(f"member {name!r} carries a NUL byte")
        if ".." in pure.parts:
            raise TarRefused(f"member {name!r} carries a '..' segment")
        if not pure.parts:
            continue  # the run directory itself, tar's '.'
        if member.isdir():
            out.joinpath(*pure.parts).mkdir(parents=True, exist_ok=True)
            continue
        if not member.isfile():
            raise TarRefused(
                f"member {name!r} is not a regular file or directory -- no symlinks, "
                "no links, no devices in a fetched run"
            )
        count += 1
        if count > FETCH_MAX_FILES:
            raise TarRefused(f"member {name!r} is past the {FETCH_MAX_FILES}-file ceiling")
        total += member.size
        if total > FETCH_MAX_BYTES:
            raise TarRefused(f"member {name!r} is past the {FETCH_MAX_BYTES}-byte ceiling")
        if not created:
            out.mkdir(parents=True, exist_ok=True)
            created = True
        target = out.joinpath(*pure.parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        source = tar.extractfile(member)
        with target.open("wb") as sink:
            copied = 0
            while chunk := source.read(CHUNK):
                sink.write(chunk)
                copied += len(chunk)
        if copied != member.size:
            raise TarRefused(f"member {name!r} declared {member.size} bytes but carried {copied}")
        files.append({"path": str(pure), "size": member.size})
    files.sort(key=lambda entry: entry["path"])
    return {"run_name": run_name, "total_bytes": total, "files": files}


def main(argv: list[str] | None = None) -> int:
    require_python()
    args = build_parser().parse_args(argv)
    run_name = parse_run_name(args.run_name)
    out = Path(args.out)
    if out.exists() and (not out.is_dir() or any(out.iterdir())):
        fail(
            f"--out {out} must be a new directory or an empty existing one; nothing was fetched",
            EXIT_USAGE,
        )
    existing = record_precheck(args.record)
    config = load_config()
    remote = run_dir(config, run_name)

    import subprocess  # lazy: --help must not pay for it
    import tarfile  # lazy: --help must not pay for it

    try:
        proc = subprocess.Popen(
            ssh_argv(config, quote_tokens(["tar", "-c", "-f", "-", "-C", remote, "."])),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
    except FileNotFoundError:
        fail(
            "ssh was not found on PATH; the fixed scripts reach the cluster through ssh",
            EXIT_TRANSPORT,
        )
    try:
        stream = read_stream(proc.stdout)
    except StreamTooBig:
        proc.kill()
        proc.wait()
        proc.stdout.close()
        proc.stderr.close()
        fail(
            f"the run directory is over the fetch ceiling ({FETCH_MAX_BYTES} bytes of files "
            "plus archive overhead); clean the run directory, or move the big artifacts "
            "out of band",
            EXIT_REMOTE,
        )
    _, stderr_raw = proc.communicate()
    code = proc.returncode
    stderr = relay_stderr(stderr_raw, config)
    classify_exit(code, stderr, "the fetch step")
    try:
        manifest = extract_stream(stream, out, run_name)
    except tarfile.TarError as error:
        fail(
            f"the tar stream is unreadable ({error}); the run directory may hold a corrupt file",
            EXIT_REMOTE,
        )
    except TarRefused as refused:
        fail(f"refused the tar stream: {refused}", EXIT_REMOTE)
    except OSError as error:
        fail(
            f"the fetched files could not be written under {out} ({error.strerror or error}); "
            "any members written before it stay -- fetch again into a new --out",
            EXIT_REMOTE,
        )
    fresh = {
        "gateway": GATEWAY,
        "run_name": run_name,
        "observed": today_utc(),
        "artifacts": manifest,
    }
    emit(finish_record(args.record, existing, fresh))
    return EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())
