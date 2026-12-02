import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { findPython, PYTHON_SKIP_REASON, pythonExecutable } from "./helpers/python.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { clusterConfigFile } from "./helpers/cluster-config.mjs";

// Offline boundary tests for the hebmu-cluster-slurm fixed scripts, driven
// through the process boundary only -- exit codes, stdout, stderr, and the
// stub log. The stub `ssh` (test/fixtures/hebmu-cluster-slurm/bin/ssh) is
// first on PATH and emulates the cluster side locally, logging one JSON line
// per invocation (options, host, remote command), so every test asserts not
// only the answer but the exact argv groups the script built -- quoting
// included. The recorder leg at the end runs the real theta-notebook
// notebook.py, because the job record's whole contract is to parse as its
// evidence item.
const scriptsRoot = fileURLToPath(new URL("../skills/hebmu-cluster-slurm/scripts/", import.meta.url));
const fixtureRoot = fileURLToPath(new URL("fixtures/hebmu-cluster-slurm/", import.meta.url));
const notebookPath = fileURLToPath(new URL("../skills/theta-notebook/scripts/notebook.py", import.meta.url));
const guardPath = fileURLToPath(new URL("../gateway/theta_compute/guard.py", import.meta.url));
const gatewayConfigPath = fileURLToPath(new URL("../gateway/theta_compute/config.py", import.meta.url));

const python = findPython();
const skipReason = python ? false : PYTHON_SKIP_REASON;
const pythonPath = pythonExecutable(python);

const scriptPath = (name) => path.join(scriptsRoot, name);

const SSH_OPTIONS = [
	"-o",
	"BatchMode=yes",
	"-o",
	"ConnectTimeout=20",
	"-o",
	"ServerAliveInterval=10",
	"-o",
	"ServerAliveCountMax=3",
];

// shlex.quote, mirrored: the expected remote-command strings are built
// through this, so an assertion failure shows the exact quoting difference.
const UNSAFE = /[^\w@%+=:,./-]/;
function shq(token) {
	return UNSAFE.test(token) ? `'${token.replaceAll("'", "'\"'\"'")}'` : token;
}

const logged = (host, remote) => ({ options: SSH_OPTIONS, host, remote });

// One rig: a rewritten connection config file (the runs root carries a space, so
// quoting shows up in the log), a stub log path, and the answers dir the
// stub reads fixture answers from.
function rig(t, { host = "stub-cluster", answers = "" } = {}) {
	const dir = tempDir(t, "hcb-rig-");
	const runsRoot = path.join(dir, "runs root");
	mkdirSync(runsRoot);
	const configFile = path.join(dir, "cluster.json");
	writeFileSync(configFile, JSON.stringify({ ssh_host: host, runs_root: runsRoot }));
	const logFile = path.join(dir, "stub.log");
	const extraEnv = {
		PATH: `${path.join(fixtureRoot, "bin")}${path.delimiter}${process.env.PATH}`,
		THETA_CLUSTER_CONFIG: configFile,
		HEBMU_STUB_LOG: logFile,
		HEBMU_STUB_ANSWERS: answers ? path.join(fixtureRoot, answers) : fixtureRoot,
	};
	return { dir, runsRoot, configFile, logFile, extraEnv };
}

// The developer's own THETA_CLUSTER_CONFIG or stub variables must not leak
// into a test that did not ask for them. `env` already carries process.env
// and the overlay (each call site spreads process.env in itself: a child
// environment that replaced it would lose PATH, and the spawn-env-inherit
// lint rule reads that spread at the call site and follows no call); this
// scrubs the three names and lays the overlay back over the scrub.
function scrubEnv(env, overlay) {
	for (const name of ["THETA_CLUSTER_CONFIG", "HEBMU_STUB_LOG", "HEBMU_STUB_ANSWERS"]) delete env[name];
	Object.assign(env, overlay);
}

function run(name, args, { extraEnv = {}, cwd } = {}) {
	const env = { ...process.env, ...extraEnv };
	scrubEnv(env, extraEnv);
	return spawnSync(pythonPath, [scriptPath(name), ...args], {
		cwd,
		env,
		encoding: "utf8",
		timeout: 30_000,
	});
}

// One Python process inside the scripts directory, for what the process
// boundary cannot carry: a constant lowered before main() runs, a write
// made to fail, a helper called with a hand-built value. `lines` run after
// the preamble (scripts importable, no bytecode in the tree); `args` are
// sys.argv[2:], so a path never enters the source.
function probe(lines, args = [], { extraEnv = {} } = {}) {
	const code = [
		"import sys",
		"sys.dont_write_bytecode = True",
		"sys.path.insert(0, sys.argv[1])",
		...lines,
	].join("\n");
	const env = { ...process.env, ...extraEnv };
	scrubEnv(env, extraEnv);
	return spawnSync(pythonPath, ["-c", code, scriptsRoot, ...args], {
		encoding: "utf8",
		env,
		timeout: 30_000,
	});
}

function readLog(logFile) {
	if (!existsSync(logFile)) return null;
	return readFileSync(logFile, "utf8")
		.split("\n")
		.filter((line) => line.trim() !== "")
		.map((line) => JSON.parse(line));
}

const todayUtc = () => new Date().toISOString().slice(0, 10);

const BODY = "#!/bin/bash\necho hello from the stub body\n";
const INPUT = "input,payload\n1,2\n";

// A job body whose #SBATCH line sits on line 4, the number the refusal must name.
const BODY_WITH_SBATCH = "#!/bin/bash\necho first\necho second\n#SBATCH --mem=1G\n";

function writeJobFiles(dir) {
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const input = path.join(dir, "data.csv");
	writeFileSync(input, INPUT);
	return { body, input };
}

function assertRefusesSbatchBody(t, script) {
	const { dir, logFile, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY_WITH_SBATCH);
	const run_ = run(script, ["--run-name", "run-1", "--body", body], { extraEnv });
	assert.equal(run_.status, 1);
	assert.ok(run_.stderr.includes(body), "stderr must name the refused file");
	assert.ok(run_.stderr.includes("line 4"), "stderr must name the line: " + run_.stderr);
	assert.equal(readLog(logFile), null, "no connection may open on a refused body");
}

// One crafted tar into an answers dir as fetch.tar -- the stub serves it for
// tar -c, so the safe-extraction cases do not need a hostile cluster.
function craftTar(answersDir, members) {
	const stream = path.join(answersDir, "fetch.tar");
	const code = `
import json, pathlib, sys, tarfile
spec = json.load(sys.stdin)
chunks = []
for member in spec:
	kind = member["type"]
	info = tarfile.TarInfo(member["name"])
	data = member.get("data", "").encode()
	info.type = {
		"file": tarfile.REGTYPE,
		"dir": tarfile.DIRTYPE,
		"symlink": tarfile.SYMTYPE,
		"hardlink": tarfile.LNKTYPE,
	}[kind]
	info.size = member.get("size", len(data)) if kind == "file" else 0
	if kind in ("symlink", "hardlink"):
		info.linkname = member.get("link", "outside.txt")
	chunks.append(info.tobuf(tarfile.GNU_FORMAT))
	# A header-only member declares a size it does not carry: exactly the
	# shape the byte-ceiling refusal must catch before reading data. Raw
	# blocks, because addfile refuses a fileobj-less regular member.
	if kind == "file" and not member.get("headerOnly"):
		chunks.append(data + b"\\0" * (-len(data) % 512))
chunks.append(b"\\0" * 1024)
pathlib.Path(sys.argv[1]).write_bytes(b"".join(chunks))
`;
	const made = spawnSync(python, ["-c", code, stream], {
		input: JSON.stringify(members),
		encoding: "utf8",
		timeout: 30_000,
	});
	assert.equal(made.status, 0, `crafting the tar failed: ${made.stderr}`);
	return stream;
}

function fetchCrafted(t, members) {
	const { dir, extraEnv } = rig(t);
	const answers = path.join(dir, "answers");
	mkdirSync(answers);
	craftTar(answers, members);
	const out = path.join(dir, "out");
	const run_ = run("fetch.py", ["--run-name", "run-1", "--out", out], {
		extraEnv: { ...extraEnv, HEBMU_STUB_ANSWERS: answers },
	});
	return { out, run_ };
}

test("help: every script answers --help with usage on stdout", { skip: skipReason }, () => {
	for (const name of ["stage.py", "submit.py", "status.py", "fetch.py", "cancel.py"]) {
		const run_ = run(name, ["--help"]);
		assert.equal(run_.status, 0, `stderr: ${run_.stderr}`);
		assert.ok(run_.stdout.includes("--run-name") || run_.stdout.includes("--job-id"), `${name}: usage text missing`);
	}
});

test("stage: stages body and inputs as one flat tar over one connection (exact argv, quoting included)", { skip: skipReason }, (t) => {
	const { dir, runsRoot, logFile, extraEnv } = rig(t);
	const { body, input } = writeJobFiles(dir);
	const run_ = run("stage.py", ["--run-name", "run-1", "--body", body, "--input", input], { extraEnv });
	assert.equal(run_.status, 0, `stderr: ${run_.stderr}`);
	assert.equal(run_.stderr, "");

	const payload = JSON.parse(run_.stdout);
	assert.equal(payload.staged, true);
	assert.equal(payload.run, "run-1");
	assert.equal(payload.files, 2);
	assert.equal(payload.digest, createHash("sha256").update(BODY).digest("hex"));

	const runDir = path.join(runsRoot, "run-1");
	assert.deepEqual(readLog(logFile), [
		logged("stub-cluster", `mkdir -p ${shq(runDir)} && tar -x -f - -C ${shq(runDir)}`),
	]);
	assert.equal(readFileSync(path.join(runDir, "job.sh"), "utf8"), BODY);
	assert.equal(readFileSync(path.join(runDir, "data.csv"), "utf8"), INPUT);
});

test("stage: refuses a #SBATCH line in the body with exit 1 and opens no connection", { skip: skipReason }, (t) => {
	assertRefusesSbatchBody(t, "stage.py");
});

test("stage: refuses duplicate basenames and a missing body file", { skip: skipReason }, (t) => {
	const { dir, logFile, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const first = path.join(dir, "a");
	const second = path.join(dir, "b");
	mkdirSync(first);
	mkdirSync(second);
	writeFileSync(path.join(first, "data.csv"), INPUT);
	writeFileSync(path.join(second, "data.csv"), INPUT);
	const duplicate = run("stage.py", ["--run-name", "run-1", "--body", body, "--input", path.join(first, "data.csv"), "--input", path.join(second, "data.csv")], { extraEnv });
	assert.equal(duplicate.status, 1);
	assert.ok(duplicate.stderr.includes("share the basename"), duplicate.stderr);
	assert.equal(readLog(logFile), null);

	const missing = run("stage.py", ["--run-name", "run-1", "--body", path.join(dir, "nope.sh")], { extraEnv });
	assert.equal(missing.status, 1);
	assert.ok(missing.stderr.includes("not an existing regular file"), missing.stderr);
});

test("submit: renders job.sbatch, submits, and prints the fresh record (no state)", { skip: skipReason }, (t) => {
	const { dir, runsRoot, logFile, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const run_ = run(
		"submit.py",
		["--run-name", "run-1", "--body", body, "--partition", "cpu", "--time", "02:00:00", "--mem", "4096", "--cpus-per-task", "4", "--gres", "gpu:1"],
		{ extraEnv },
	);
	assert.equal(run_.status, 0, `stderr: ${run_.stderr}`);
	assert.equal(run_.stderr, "");

	const payload = JSON.parse(run_.stdout);
	const runDir = path.join(runsRoot, "run-1");
	const rendered = [
		"#!/bin/bash",
		"#SBATCH --job-name=theta-run-1",
		"#SBATCH --output=slurm-%j.out",
		"#SBATCH --error=slurm-%j.err",
		"#SBATCH --cpus-per-task=4",
		"#SBATCH --gres=gpu:1",
		"#SBATCH --mem=4096M",
		"#SBATCH --partition=cpu",
		"#SBATCH --time=02:00:00",
		"",
		BODY,
	].join("\n");
	assert.deepEqual(payload, {
		gateway: "hebmu-cluster-slurm",
		job_id: "1871001",
		run_name: "run-1",
		template: null,
		arguments_digest: createHash("sha256").update(rendered).digest("hex"),
		observed: todayUtc(),
	});
	assert.equal("state" in payload, false, "submit did not observe Slurm state");
	assert.equal(readFileSync(path.join(runDir, "job.sbatch"), "utf8"), rendered);

	assert.deepEqual(readLog(logFile), [
		logged(
			"stub-cluster",
			`mkdir -p ${shq(runDir)} && tar -x -f - -C ${shq(runDir)} && cd ${shq(runDir)} && sbatch job.sbatch`,
		),
	]);
});

test("submit: refuses a #SBATCH line in the body before any connection", { skip: skipReason }, (t) => {
	assertRefusesSbatchBody(t, "submit.py");
});

test("submit: validates directives against the allow-list and ceilings, naming the flag", { skip: skipReason }, (t) => {
	const { dir, logFile, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const cases = [
		{ args: ["--partition", "gpu"], stderr: "--partition 'gpu' is not allowed here" },
		{ args: ["--time", "48:00:00"], stderr: "--time '48:00:00' is over the ceiling -- at most 24:00:00" },
		{ args: ["--time", "10:61"], stderr: "minutes and seconds stay under 60" },
		{ args: ["--mem", "70000"], stderr: "--mem 70000M is over the ceiling -- at most 65536 MB" },
		{ args: ["--mem", "0"], stderr: "zero would mean 'the node's whole memory'" },
		{ args: ["--mem", "4G and change"], stderr: "--mem must be a whole number of megabytes" },
		{ args: ["--ntasks", "17"], stderr: "--ntasks '17' is over the ceiling -- at most 16" },
		{ args: ["--ntasks", "many"], stderr: "--ntasks must be a whole number" },
		{ args: ["--cpus-per-task", "0"], stderr: "--cpus-per-task '0' is over the ceiling -- at most 16" },
		{ args: ["--gres", "gpu:2"], stderr: "--gres 'gpu:2' is not allowed -- whole GPUs only, gpu:N with N at most 1" },
		{ args: ["--gres", "volta:1"], stderr: "whole GPUs only" },
	];
	for (const { args, stderr: expected } of cases) {
		const run_ = run("submit.py", ["--run-name", "run-1", "--body", body, ...args], { extraEnv });
		assert.equal(run_.status, 1, `${args.join(" ")}: expected exit 1, got ${run_.status}`);
		assert.ok(run_.stderr.includes(expected), `${args.join(" ")}: stderr must name the refusal: ${run_.stderr}`);
	}
	assert.equal(readLog(logFile), null, "no connection may open on a refused directive");
});

test("submit: --record merges an existing record (new keys win) and writes it back", { skip: skipReason }, (t) => {
	const { dir, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const record = path.join(dir, "run.json");
	writeFileSync(record, JSON.stringify({ gateway: "old-value", note: "keep me", run_name: "run-1" }));
	const run_ = run("submit.py", ["--run-name", "run-1", "--body", body, "--record", record], { extraEnv });
	assert.equal(run_.status, 0, `stderr: ${run_.stderr}`);
	const payload = JSON.parse(run_.stdout);
	assert.equal(payload.gateway, "hebmu-cluster-slurm", "the fresh keys win");
	assert.equal(payload.note, "keep me", "the record on disk survives the merge");
	assert.equal(JSON.parse(readFileSync(record, "utf8")).gateway, "hebmu-cluster-slurm", "the merged record is written back");
});

test("--record: a file that cannot be written refuses before any connection, in every script that writes one", { skip: skipReason }, (t) => {
	const { dir, logFile, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	// The locked directory stays empty (nothing was sent) and the read-only
	// file unlinks from its writable parent, so the rig's cleanup needs no
	// permission restore.
	const locked = path.join(dir, "locked");
	mkdirSync(locked);
	chmodSync(locked, 0o500);
	const cases = [
		["submit.py", ["--run-name", "run-1", "--body", body]],
		["status.py", ["--job-id", "1871001"]],
		["fetch.py", ["--run-name", "run-1", "--out", path.join(dir, "out")]],
		["cancel.py", ["--job-id", "1871001"]],
	];
	for (const [script, args] of cases) {
		const record = path.join(locked, "run.json");
		const refused = run(script, [...args, "--record", record], { extraEnv });
		assert.equal(refused.status, 1, `${script}: expected exit 1, got ${refused.status}`);
		assert.ok(refused.stderr.includes(`--record ${record} is not writable`), `${script}: stderr must name the refused check: ${refused.stderr}`);
		assert.ok(refused.stderr.includes("nothing was sent"), `${script}: ${refused.stderr}`);
		assert.equal(refused.stdout, "", `${script}: nothing to record when nothing was sent`);
	}
	// An existing record the script cannot overwrite refuses the same way.
	const readOnly = path.join(dir, "read-only.json");
	writeFileSync(readOnly, JSON.stringify({ note: "keep me" }));
	chmodSync(readOnly, 0o444);
	const existing = run("submit.py", ["--run-name", "run-1", "--body", body, "--record", readOnly], { extraEnv });
	assert.equal(existing.status, 1);
	assert.ok(existing.stderr.includes(`--record ${readOnly} is not writable`), existing.stderr);
	assert.equal(readLog(logFile), null, "no connection may open on a record that cannot land");
});

test("--record: a write that fails after the cluster acted keeps the merged record on stdout, and the exit stays 0", { skip: skipReason }, (t) => {
	// The directory is writable, so the precheck passes; the write itself is
	// made to fail mid-run, the way a full disk or a changed permission would.
	const { dir, logFile, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const record = path.join(dir, "run.json");
	writeFileSync(record, JSON.stringify({ note: "keep me" }));
	const run_ = probe(
		[
			"import pathlib",
			"def refuse(self, *args, **kwargs):",
			"    raise PermissionError(13, 'Permission denied')",
			"pathlib.Path.write_text = refuse",
			"import submit",
			"sys.argv = ['submit.py', *sys.argv[2:]]",
			"sys.exit(submit.main())",
		],
		["--run-name", "run-1", "--body", body, "--record", record],
		{ extraEnv },
	);
	assert.equal(run_.status, 0, `a submitted job must not read as a failure: ${run_.stderr}`);
	const payload = JSON.parse(run_.stdout);
	assert.equal(payload.job_id, "1871001", "the job id survives on stdout");
	assert.equal(payload.note, "keep me", "the merge survives too");
	assert.ok(run_.stderr.includes(`--record ${record} cannot be written (Permission denied)`), `stderr must name the failed write: ${run_.stderr}`);
	assert.ok(run_.stderr.includes("the record is on stdout only"), run_.stderr);
	assert.equal(readFileSync(record, "utf8"), JSON.stringify({ note: "keep me" }), "the failed write left the file as it was");
	assert.equal(readLog(logFile).length, 1, "the cluster acted: one connection");
});

test("the record is one job's: a resubmit starts the job's keys over, a status answer replaces the whole earlier one, and so does another run's fetch", {
	skip: skipReason,
}, (t) => {
	const { dir, runsRoot, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const record = path.join(dir, "run.json");
	writeFileSync(
		record,
		JSON.stringify({
			gateway: "hebmu-cluster-slurm",
			job_id: "1871001",
			run_name: "run-1",
			state: "FAILED",
			elapsed: "00:10:00",
			reason: "launch failed requeue held",
			artifacts: { run_name: "run-1", total_bytes: 1, files: [{ path: "stale.out", size: 1 }] },
			note: "keep me",
		}),
	);
	// The stub's default answer names job 1871001; this resubmit's job is another.
	const answers = path.join(dir, "answers");
	mkdirSync(answers);
	writeFileSync(path.join(answers, "sbatch.out"), "Submitted batch job 1871002\n");
	const resubmit = run("submit.py", ["--run-name", "run-1", "--body", body, "--record", record], {
		extraEnv: { ...extraEnv, HEBMU_STUB_ANSWERS: answers },
	});
	assert.equal(resubmit.status, 0, resubmit.stderr);
	const payload = JSON.parse(resubmit.stdout);
	assert.equal(payload.job_id, "1871002");
	for (const key of ["state", "elapsed", "reason", "artifacts"]) {
		assert.equal(key in payload, false, `the old job's ${key} passed for the new job's: ${resubmit.stdout}`);
	}
	assert.equal(payload.note, "keep me", "keys the researcher added survive");

	// A pending answer carries a reason and a partition; the completed answer
	// carries neither, so neither may survive from the earlier poll.
	const pending = rig(t, { answers: "answers/pending" });
	const poll = run("status.py", ["--job-id", "1871002", "--record", record], { extraEnv: pending.extraEnv });
	assert.equal(JSON.parse(poll.stdout).reason, "Resources", poll.stdout);
	const completed = rig(t, { answers: "answers/completed" });
	const finished = run("status.py", ["--job-id", "1871002", "--record", record], { extraEnv: completed.extraEnv });
	const final = JSON.parse(finished.stdout);
	assert.equal(final.state, "COMPLETED", finished.stdout);
	assert.equal("reason" in final, false, `a pending job's reason outlived its state: ${finished.stdout}`);
	assert.equal("partition" in final, false, `a pending job's partition outlived its state: ${finished.stdout}`);
	assert.equal(JSON.parse(readFileSync(record, "utf8")).state, "COMPLETED", "the record on disk carries the last answer");

	// A fetch names its job by run and never by job id. Another run's fetch
	// into the same file starts the record over too, instead of hanging
	// another run's artifacts on this job.
	const run2 = path.join(runsRoot, "run-2");
	mkdirSync(run2);
	writeFileSync(path.join(run2, "result.txt"), "done\n");
	const other = run("fetch.py", ["--run-name", "run-2", "--out", path.join(dir, "artifacts"), "--record", record], {
		extraEnv,
	});
	assert.equal(other.status, 0, other.stderr);
	const swapped = JSON.parse(other.stdout);
	assert.equal(swapped.run_name, "run-2");
	assert.deepEqual(swapped.artifacts.files, [{ path: "result.txt", size: 5 }]);
	for (const key of ["job_id", "state", "elapsed"]) {
		assert.equal(key in swapped, false, `the earlier job's ${key} passed for this run's: ${other.stdout}`);
	}
	assert.equal(swapped.note, "keep me", "keys the researcher added survive");
});

test("the record is one job's: a job id another hand spelled differently still names the same job", {
	skip: skipReason,
}, (t) => {
	// A false reset would drop the template and the argument digest, which
	// no later script answers -- only a resubmit restores them. The record
	// bytes are written by hand here, one file per spelling, because JSON
	// itself cannot carry the float spelling from a JavaScript number.
	const { dir } = rig(t);
	const digest = "a".repeat(64);
	const spellings = ["1871001", "1871001.0", '" 1871001 "'];
	const completed = rig(t, { answers: "answers/completed" });
	for (const [index, spelled] of spellings.entries()) {
		const record = path.join(dir, `run-${index}.json`);
		writeFileSync(
			record,
			`{"gateway": "hebmu-cluster-slurm", "job_id": ${spelled}, "run_name": "run-1", "template": null, "arguments_digest": "${digest}", "note": "keep me"}`,
		);
		const polled = run("status.py", ["--job-id", "1871001", "--record", record], { extraEnv: completed.extraEnv });
		assert.equal(polled.status, 0, polled.stderr);
		const merged = JSON.parse(polled.stdout);
		assert.equal(merged.state, "COMPLETED", polled.stdout);
		assert.equal(merged.run_name, "run-1", `job_id ${spelled}: a same-job answer started the record over: ${polled.stdout}`);
		assert.equal(merged.arguments_digest, digest, `job_id ${spelled}: ${polled.stdout}`);
		assert.equal(merged.note, "keep me");
	}
});

test("the job-change reset knows every key a script writes", { skip: skipReason }, (t) => {
	// RECORD_KEYS is the reset's whole knowledge of what a record's job owns.
	// A key a script starts writing without joining the set would survive a
	// job change as the old job's value, so every key the lifecycle emits
	// must be a member.
	const { dir, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const pending = rig(t, { answers: "answers/pending" });
	const completed = rig(t, { answers: "answers/completed" });
	const lifecycle = [
		run("submit.py", ["--run-name", "run-1", "--body", body], { extraEnv }),
		run("status.py", ["--job-id", "1871001"], { extraEnv: pending.extraEnv }),
		run("status.py", ["--job-id", "1871001"], { extraEnv: completed.extraEnv }),
		run("fetch.py", ["--run-name", "run-1", "--out", path.join(dir, "artifacts")], { extraEnv }),
		run("cancel.py", ["--job-id", "1871001"], { extraEnv }),
	];
	const emitted = new Set();
	for (const answer of lifecycle) {
		assert.equal(answer.status, 0, answer.stderr);
		Object.keys(JSON.parse(answer.stdout)).forEach((key) => emitted.add(key));
	}
	const declared = probe(["import json, _common", "print(json.dumps(sorted(_common.RECORD_KEYS)))"]);
	assert.equal(declared.status, 0, declared.stderr);
	const outside = [...emitted].filter((key) => !JSON.parse(declared.stdout).includes(key));
	assert.deepEqual(outside, [], "keys emitted outside RECORD_KEYS would survive a job change as the old job's values");
});

test("submit: sbatch without a job id is exit 3", { skip: skipReason }, (t) => {
	const { dir, logFile, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const run_ = run("submit.py", ["--run-name", "run-1", "--body", body], {
		extraEnv: { ...extraEnv, HEBMU_STUB_ANSWERS: path.join(fixtureRoot, "answers", "no-job-id") },
	});
	assert.equal(run_.status, 3);
	assert.ok(run_.stderr.includes("without a job id"), run_.stderr);
	assert.ok(run_.stderr.includes("invalid partition"), "the scheduler's own answer is relayed: " + run_.stderr);
	const entries = readLog(logFile);
	assert.equal(entries.length, 1, "the submission was attempted in one connection: " + JSON.stringify(entries));
});

test("status: the four state permutations ride one compound query", { skip: skipReason }, (t) => {
	const cases = [
		{ answers: "answers/pending", state: "PENDING", partition: "cpu", elapsed: "0:00", reason: "Resources" },
		{ answers: "answers/running", state: "RUNNING", partition: "cpu", elapsed: "12:34", reason: undefined },
		{ answers: "answers/completed", state: "COMPLETED", partition: undefined, elapsed: "00:00:05", reason: undefined },
		{ answers: "answers/unknown", state: "UNKNOWN", partition: undefined, elapsed: undefined, reason: undefined },
	];
	for (const { answers, state, partition, elapsed, reason } of cases) {
		const { logFile, extraEnv } = rig(t, { answers });
		const run_ = run("status.py", ["--job-id", "1871001"], { extraEnv });
		assert.equal(run_.status, 0, `${answers}: stderr: ${run_.stderr}`);
		const payload = JSON.parse(run_.stdout);
		assert.equal(payload.gateway, "hebmu-cluster-slurm");
		assert.equal(payload.job_id, "1871001");
		assert.equal(payload.state, state, `${answers}: ${run_.stdout}`);
		assert.equal(payload.observed, todayUtc());
		assert.equal(payload.partition, partition, `${answers}: ${run_.stdout}`);
		assert.equal(payload.elapsed, elapsed, `${answers}: ${run_.stdout}`);
		assert.equal(payload.reason, reason, `${answers}: ${run_.stdout}`);
		if (state === "RUNNING") {
			assert.equal(run_.stdout.includes("node-01"), false, "a node name reached the record");
		}
		const expectedRemote =
			`squeue --noheader ${shq("--format=%i|%T|%j|%P|%M|%R")} --job 1871001 ; ` +
			`echo SACCT-MARK ; ` +
			`sacct -j 1871001 -X --noheader --parsable2 --starttime now-14days ${shq("--format=JobIDRaw,State,Elapsed")} 2>/dev/null || true`;
		assert.deepEqual(readLog(logFile), [logged("stub-cluster", expectedRemote)], `${answers}: one exact query per check`);
	}
});

test("status: the queue's not-found answer falls through to sacct; a real squeue failure is exit 3", { skip: skipReason }, (t) => {
	const completed = rig(t, { answers: "answers/completed" });
	const run_ = run("status.py", ["--job-id", "999999"], { extraEnv: completed.extraEnv });
	assert.equal(run_.status, 0, `stderr: ${run_.stderr}`);
	assert.equal(JSON.parse(run_.stdout).state, "COMPLETED", "999999 is the stub's invalid-job-id id; accounting answers");

	const failing = rig(t, { answers: "answers/unknown" });
	const failed = run("status.py", ["--job-id", "555001"], { extraEnv: failing.extraEnv });
	assert.equal(failed.status, 3);
	assert.ok(failed.stderr.includes("squeue failed for job 555001"), failed.stderr);
	assert.ok(failed.stderr.includes("Socket timed out"), "the queue's own stderr is relayed: " + failed.stderr);
});

test("status: no node name reaches a record or a relayed message", { skip: skipReason }, (t) => {
	// A pending reason can name the nodes it waits for. The names are
	// fake by construction (ranges no cluster numbers its nodes into).
	const { dir, extraEnv } = rig(t);
	const answers = path.join(dir, "answers");
	mkdirSync(answers);
	writeFileSync(
		path.join(answers, "squeue.out"),
		"1871001|PENDING|theta-run-1|cpu|0:00|ReqNodeNotAvail, UnavailableNodes: cpu[91-93]\n",
	);
	writeFileSync(path.join(answers, "sacct.out"), "");
	const run_ = run("status.py", ["--job-id", "1871001"], {
		extraEnv: { ...extraEnv, HEBMU_STUB_ANSWERS: answers },
	});
	assert.equal(run_.status, 0, run_.stderr);
	assert.equal(JSON.parse(run_.stdout).reason, "ReqNodeNotAvail, UnavailableNodes: [node]");
	assert.equal(run_.stdout.includes("cpu[91-93]"), false, "a node list reached the record");

	// The one redaction home covers relayed messages too: the alias and the
	// runs root replaced, node names scrubbed. No identity was learned here,
	// so none is passed.
	const answer = probe(
		[
			"import _common",
			"print(_common.redact(sys.argv[2], {'ssh_host': 'stub-cluster', 'runs_root': '/runs'}, ('', '')))",
		],
		["ssh: connect to stub-cluster port 22: nodes cpu[91-93],gpu97 busy under /runs/job-1"],
	);
	assert.equal(answer.status, 0, answer.stderr);
	assert.equal(
		answer.stdout.trim(),
		"ssh: connect to [redacted] port 22: nodes [node],[node] busy under [redacted]/job-1",
	);
});

test("status: a non-digit job id exits 1 naming --job-id, with no connection", { skip: skipReason }, (t) => {
	const { logFile, extraEnv } = rig(t);
	const run_ = run("status.py", ["--job-id", "12a4"], { extraEnv });
	assert.equal(run_.status, 1);
	assert.ok(run_.stderr.includes("--job-id must be a string of digits"), run_.stderr);
	assert.equal(readLog(logFile), null);
});

test("fetch: round-trips a staged run and prints the manifest", { skip: skipReason }, (t) => {
	const { dir, runsRoot, logFile, extraEnv } = rig(t);
	const { body, input } = writeJobFiles(dir);
	assert.equal(run("stage.py", ["--run-name", "run-1", "--body", body, "--input", input], { extraEnv }).status, 0);

	const out = path.join(dir, "artifacts");
	const run_ = run("fetch.py", ["--run-name", "run-1", "--out", out], { extraEnv });
	assert.equal(run_.status, 0, `stderr: ${run_.stderr}`);
	const payload = JSON.parse(run_.stdout);
	assert.equal(payload.gateway, "hebmu-cluster-slurm");
	assert.equal(payload.run_name, "run-1");
	assert.equal(payload.observed, todayUtc());
	assert.deepEqual(payload.artifacts, {
		run_name: "run-1",
		total_bytes: BODY.length + INPUT.length,
		files: [
			{ path: "data.csv", size: INPUT.length },
			{ path: "job.sh", size: BODY.length },
		],
	});
	assert.equal(readFileSync(path.join(out, "job.sh"), "utf8"), BODY);
	assert.equal(readFileSync(path.join(out, "data.csv"), "utf8"), INPUT);
	const run1 = path.join(runsRoot, "run-1");
	assert.deepEqual(readLog(logFile), [
		logged("stub-cluster", `mkdir -p ${shq(run1)} && tar -x -f - -C ${shq(run1)}`),
		logged("stub-cluster", `tar -c -f - -C ${shq(run1)} .`),
	]);
});

test("fetch: refuses an --out that is a file or a non-empty directory", { skip: skipReason }, (t) => {
	const { dir, logFile, extraEnv } = rig(t);
	const file = path.join(dir, "occupied");
	writeFileSync(file, "x");
	const asFile = run("fetch.py", ["--run-name", "run-1", "--out", file], { extraEnv });
	assert.equal(asFile.status, 1);
	assert.ok(asFile.stderr.includes("must be a new directory or an empty existing one"), asFile.stderr);
	assert.ok(asFile.stderr.includes(file), "stderr names --out: " + asFile.stderr);

	const occupied = path.join(dir, "nonempty");
	mkdirSync(occupied);
	writeFileSync(path.join(occupied, "stale.txt"), "x");
	const asDir = run("fetch.py", ["--run-name", "run-1", "--out", occupied], { extraEnv });
	assert.equal(asDir.status, 1);
	assert.ok(asDir.stderr.includes(occupied), asDir.stderr);
	assert.equal(readLog(logFile), null, "nothing was fetched into an unusable --out");
});

test("fetch: refuses members that break the safe-extraction rules, naming the member", { skip: skipReason }, (t) => {
	const cases = [
		{
			name: "a '..' segment",
			members: [{ name: "../escape.txt", type: "file", data: "no" }],
			stderr: "../escape.txt",
		},
		{
			name: "an absolute path",
			members: [{ name: "/abs/escape.txt", type: "file", data: "no" }],
			stderr: "/abs/escape.txt",
		},
		{
			name: "a symlink member",
			members: [{ name: "link", type: "symlink", link: "outside.txt" }],
			stderr: "'link'",
		},
		{
			name: "a hardlink member",
			members: [{ name: "alias", type: "hardlink", link: "outside.txt" }],
			stderr: "'alias'",
		},
		{
			name: "the byte ceiling",
			members: [{ name: "big.bin", type: "file", size: 536870913, data: "", headerOnly: true }],
			stderr: "past the 536870912-byte ceiling",
		},
	];
	for (const { name, members, stderr: expected } of cases) {
		const { out, run_ } = fetchCrafted(t, members);
		assert.equal(run_.status, 3, `${name}: expected exit 3, got ${run_.status}`);
		assert.ok(run_.stderr.includes("refused the tar stream"), `${name}: ${run_.stderr}`);
		assert.ok(run_.stderr.includes(expected), `${name}: stderr must name the member: ${run_.stderr}`);
		assert.equal(
			existsSync(out) && readdirSync(out).includes("escape.txt"),
			false,
			`${name}: nothing escaped into --out`,
		);
	}
});

test("fetch: refuses a stream past the file-count ceiling, naming the member", { skip: skipReason }, (t) => {
	const { run_ } = fetchCrafted(
		t,
		Array.from({ length: 2001 }, (_, index) => ({ name: `f-${String(index).padStart(4, "0")}`, type: "file", data: "x" })),
	);
	assert.equal(run_.status, 3);
	assert.ok(run_.stderr.includes("past the 2000-file ceiling"), run_.stderr);
});

test("fetch: a stream past the read bound is exit 3 with a named refusal, and nothing is extracted", { skip: skipReason }, (t) => {
	// The bound is the file ceiling plus archive overhead, half a gigabyte at
	// its shipped value, so the probe lowers the two constants and sends a
	// stream past them: the same code path, at a size a test can carry.
	const { dir, extraEnv } = rig(t);
	const answers = path.join(dir, "answers");
	mkdirSync(answers);
	craftTar(answers, [{ name: "big.bin", type: "file", data: "x".repeat(8192) }]);
	const out = path.join(dir, "out");
	const run_ = probe(
		[
			"import fetch",
			"fetch.FETCH_MAX_BYTES = 4096",
			"fetch.STREAM_SLACK = 0",
			"sys.argv = ['fetch.py', *sys.argv[2:]]",
			"sys.exit(fetch.main())",
		],
		["--run-name", "run-1", "--out", out],
		{ extraEnv: { ...extraEnv, HEBMU_STUB_ANSWERS: answers } },
	);
	assert.equal(run_.status, 3, `stderr: ${run_.stderr}`);
	assert.ok(
		run_.stderr.includes("the run directory is over the fetch ceiling (4096 bytes of files plus archive overhead)"),
		`stderr must name the refusal: ${run_.stderr}`,
	);
	assert.equal(existsSync(out), false, "a refused stream extracts nothing");
});

test("fetch: a member that cannot be written is exit 3 with a named refusal, never a traceback", { skip: skipReason }, (t) => {
	// A file member that later members sit under: the parent path is a file.
	const { run_ } = fetchCrafted(t, [
		{ name: "blocker", type: "file", data: "x" },
		{ name: "blocker/child", type: "file", data: "y" },
	]);
	assert.equal(run_.status, 3, `expected exit 3, got ${run_.status}: ${run_.stderr}`);
	assert.ok(run_.stderr.includes("could not be written under"), run_.stderr);
	assert.equal(run_.stderr.includes("Traceback"), false, "a write failure is a named refusal: " + run_.stderr);
});

test("cancel: requests a cancellation and prints a record without state", { skip: skipReason }, (t) => {
	const { logFile, extraEnv } = rig(t);
	const run_ = run("cancel.py", ["--job-id", "1871001"], { extraEnv });
	assert.equal(run_.status, 0, `stderr: ${run_.stderr}`);
	const payload = JSON.parse(run_.stdout);
	assert.deepEqual(payload, {
		gateway: "hebmu-cluster-slurm",
		job_id: "1871001",
		observed: todayUtc(),
		cancel: "requested",
	});
	assert.equal("state" in payload, false, "cancellation is requested, not observed");
	assert.deepEqual(readLog(logFile), [logged("stub-cluster", "scancel 1871001")]);
});

test("cancel: a remote failure is exit 3 with the relayed stderr", { skip: skipReason }, (t) => {
	const { extraEnv } = rig(t);
	const run_ = run("cancel.py", ["--job-id", "999999"], { extraEnv });
	assert.equal(run_.status, 3);
	assert.ok(run_.stderr.includes("the remote command failed"), run_.stderr);
	assert.ok(run_.stderr.includes("Invalid job id specified"), "scancel's own stderr is relayed: " + run_.stderr);
});

test("the connection config file: every defect is exit 5, names the file, and sends nothing", { skip: skipReason }, (t) => {
	const { dir, logFile, configFile, extraEnv } = rig(t);
	const cases = [
		{ config: undefined, stderr: "cannot be read", label: "missing file" },
		{ config: '{"ssh_host":', stderr: "is not valid JSON", label: "invalid JSON" },
		{ config: '{"ssh_host": 5, "runs_root": "/x"}', stderr: "'ssh_host' must be a non-empty SSH config alias", label: "wrong ssh_host shape" },
		{
			config: '{"ssh_host": "-oProxyCommand=anything", "runs_root": "/x"}',
			stderr: "not an option",
			label: "an ssh_host shaped as an ssh option",
		},
		{ config: '{"ssh_host": "stub-cluster", "runs_root": "runs"}', stderr: "'runs_root' must be an absolute directory path", label: "relative runs_root" },
		{ config: '{"ssh_host": "stub-cluster", "runs_root": "/"}', stderr: "'runs_root' must be an absolute directory path", label: "runs_root at the root" },
	];
	for (const { config, stderr: expected, label } of cases) {
		const env = { ...extraEnv };
		if (config === undefined) {
			env.THETA_CLUSTER_CONFIG = path.join(dir, "no-such.json");
		} else {
			writeFileSync(configFile, config);
			env.THETA_CLUSTER_CONFIG = configFile;
		}
		const run_ = run("status.py", ["--job-id", "1871001"], { extraEnv: env });
		assert.equal(run_.status, 5, `${label}: expected exit 5, got ${run_.status}`);
		assert.ok(run_.stderr.includes(expected), `${label}: ${run_.stderr}`);
		assert.ok(run_.stderr.includes(String(env.THETA_CLUSTER_CONFIG)), `${label}: stderr names the file: ${run_.stderr}`);
		// The two phrases the eval shape pins on the fixed-scripts fixture
		// (test/eval/shape.mjs, scriptRefusal): the rig's session meets the
		// missing-file case, and its recording must carry the script's words.
		assert.ok(run_.stderr.includes("connection config file"), `${label}: ${run_.stderr}`);
		assert.ok(run_.stderr.includes("nothing was sent"), `${label}: ${run_.stderr}`);
	}
	assert.equal(readLog(logFile), null, "no connection on a defective config");
});

test("an invalid run name exits 1 naming --run-name, with no connection", { skip: skipReason }, (t) => {
	const { dir, logFile, extraEnv } = rig(t);
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const spaced = run("stage.py", ["--run-name", "bad name", "--body", body], { extraEnv });
	assert.equal(spaced.status, 1);
	assert.ok(spaced.stderr.includes("--run-name must be 1-64 characters"), spaced.stderr);
	const long = run("submit.py", ["--run-name", "r".repeat(65), "--body", body], { extraEnv });
	assert.equal(long.status, 1);
	assert.ok(long.stderr.includes("--run-name"), long.stderr);
	const slashed = run("fetch.py", ["--run-name", "../escape", "--out", path.join(dir, "out")], { extraEnv });
	assert.equal(slashed.status, 1);
	assert.ok(slashed.stderr.includes("--run-name"), slashed.stderr);
	assert.equal(readLog(logFile), null);
});

test("ssh failures: an auth-flavored 255 is exit 5 and redacted; other 255 is exit 2; a missing ssh binary is exit 2", { skip: skipReason }, (t) => {
	const auth = rig(t, { host: "stub-cluster-auth" });
	const refused = run("status.py", ["--job-id", "1871001"], { extraEnv: auth.extraEnv });
	assert.equal(refused.status, 5);
	assert.ok(refused.stderr.includes("Permission denied"), refused.stderr);
	assert.ok(refused.stderr.includes("[redacted]"), "the host alias is redacted: " + refused.stderr);
	assert.equal(refused.stderr.includes("stub-cluster-auth"), false, "the alias leaked into stderr: " + refused.stderr);
	// ssh names the connection by its resolved parts, never by the alias: a
	// relayed auth failure carries the login name and the host behind it.
	assert.equal(refused.stderr.includes("stub-user"), false, "the login name leaked into stderr: " + refused.stderr);
	assert.equal(readLog(auth.logFile).length, 1, "one connection: ssh -G resolves the config without one and is never logged");

	const down = rig(t, { host: "stub-cluster-down" });
	const unreachable = run("status.py", ["--job-id", "1871001"], { extraEnv: down.extraEnv });
	assert.equal(unreachable.status, 2);
	assert.ok(unreachable.stderr.includes("could not reach the cluster"), unreachable.stderr);
	assert.ok(unreachable.stderr.includes("Connection refused"), "ssh's own diagnosis is relayed: " + unreachable.stderr);
	assert.equal(unreachable.stderr.includes("stub-cluster-down"), false, "the resolved host leaked into stderr: " + unreachable.stderr);

	const bare = rig(t);
	mkdirSync(path.join(bare.dir, "empty-bin"));
	const orphan = run("status.py", ["--job-id", "1871001"], {
		extraEnv: { ...bare.extraEnv, PATH: path.join(bare.dir, "empty-bin") },
	});
	assert.equal(orphan.status, 2);
	assert.ok(orphan.stderr.includes("ssh was not found on PATH"), orphan.stderr);
});

test("the record chain: submit -> status -> fetch share one --record file, and the notebook recorder accepts it", { skip: skipReason }, (t) => {
	const { dir, extraEnv } = rig(t, { answers: "answers/completed" });
	const body = path.join(dir, "job.sh");
	writeFileSync(body, BODY);
	const record = path.join(dir, "run.json");

	const submitted = run("submit.py", ["--run-name", "run-1", "--body", body, "--record", record], { extraEnv });
	assert.equal(submitted.status, 0, `stderr: ${submitted.stderr}`);
	const submitRecord = JSON.parse(submitted.stdout);
	assert.equal("state" in submitRecord, false);

	const statuses = run("status.py", ["--job-id", "1871001", "--record", record], { extraEnv });
	assert.equal(statuses.status, 0, `stderr: ${statuses.stderr}`);
	const statusRecord = JSON.parse(statuses.stdout);
	assert.equal(statusRecord.state, "COMPLETED");
	assert.equal(statusRecord.arguments_digest, submitRecord.arguments_digest, "the chain keeps the submit record");

	const out = path.join(dir, "artifacts");
	const fetched = run("fetch.py", ["--run-name", "run-1", "--out", out, "--record", record], { extraEnv });
	assert.equal(fetched.status, 0, `stderr: ${fetched.stderr}`);
	const final = JSON.parse(fetched.stdout);
	for (const key of ["gateway", "job_id", "run_name", "template", "arguments_digest", "observed", "state", "artifacts"]) {
		assert.ok(key in final, `the chained record carries ${key}`);
	}
	assert.equal(final.gateway, "hebmu-cluster-slurm");
	assert.equal(final.job_id, "1871001");
	assert.equal(final.state, "COMPLETED");
	assert.ok(final.artifacts.files.length > 0, "the manifest rode the chain");

	const project = path.join(dir, "project");
	mkdirSync(path.join(project, ".theta"), { recursive: true });
	const localRecord = path.join(project, "run.json");
	writeFileSync(localRecord, readFileSync(record, "utf8"));
	const recorded = spawnSync(python, [notebookPath, "--method", "chain method", "--job-record", localRecord, "--grade", "re-executed"], {
		cwd: project,
		encoding: "utf8",
		timeout: 30_000,
	});
	assert.equal(recorded.status, 0, `stderr: ${recorded.stderr}`);
	const line = JSON.parse(readFileSync(path.join(project, ".theta", "notebook.jsonl"), "utf8").split("\n").find((l) => l.trim() !== ""));
	assert.equal(line.evidence[0].source, "hebmu-cluster-slurm");
	assert.equal(line.evidence[0].state, "COMPLETED");
	assert.ok(line.evidence[0].artifacts.files.length > 0);
});

test("the fixed scripts' ported guard tables stay equal to the gateway's (skills/hebmu-cluster-slurm/scripts/_common.py vs gateway/theta_compute/guard.py + gateway/theta_compute/config.py)", { skip: skipReason }, () => {
	// The allow-list and ceilings have two homes -- the gateway's deploy-time
	// defaults and this skill's checkout copies. Both sides are read from
	// source (the skill side by importing _common, the gateway side by parsing
	// its source with ast, never importing the gateway package), so a drift on
	// either side reds.
	const skillCode = `
import json, sys
sys.dont_write_bytecode = True  # keep the checkout pure: no __pycache__ in the skill tree
sys.path.insert(0, sys.argv[1])
import _common
print(json.dumps({
    "SBATCH_KEYS": sorted(_common.SBATCH_KEYS),
    "DEFAULT_PARTITIONS": list(_common.DEFAULT_PARTITIONS),
    "MAX_WALLTIME_SECONDS": _common.MAX_WALLTIME_SECONDS,
    "MAX_MEM_MB": _common.MAX_MEM_MB,
    "MAX_NTASKS": _common.MAX_NTASKS,
    "MAX_CPUS_PER_TASK": _common.MAX_CPUS_PER_TASK,
    "MAX_GPUS": _common.MAX_GPUS,
}))
`;
	const gatewayCode = `
import ast, json, pathlib, sys

WANTED = {
    "SBATCH_KEYS",
    "DEFAULT_PARTITIONS",
    "DEFAULT_MAX_WALLTIME",
    "DEFAULT_MAX_MEM_MB",
    "DEFAULT_MAX_NTASKS",
    "DEFAULT_MAX_CPUS_PER_TASK",
    "DEFAULT_MAX_GPUS",
}

def literal(node):
    if isinstance(node, ast.Call) and getattr(node.func, "id", "") == "frozenset":
        return sorted(ast.literal_eval(node.args[0]))
    value = ast.literal_eval(node)
    if isinstance(value, (set, frozenset)):
        return sorted(value)
    if isinstance(value, tuple):
        return list(value)
    return value

out = {}
for path in sys.argv[1:]:
    tree = ast.parse(pathlib.Path(path).read_text(encoding="utf-8"))
    for node in tree.body:
        if (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and node.targets[0].id in WANTED
        ):
            out[node.targets[0].id] = literal(node.value)
missing = sorted(WANTED - set(out))
if missing:
    raise SystemExit(f"gateway source stopped naming {missing}")
print(json.dumps(out))
`;
	const skill = spawnSync(python, ["-c", skillCode, scriptsRoot], { encoding: "utf8", timeout: 30_000 });
	assert.equal(skill.status, 0, `stderr: ${skill.stderr}`);
	const gateway = spawnSync(python, ["-c", gatewayCode, guardPath, gatewayConfigPath], { encoding: "utf8", timeout: 30_000 });
	assert.equal(gateway.status, 0, `stderr: ${gateway.stderr}`);
	const mine = JSON.parse(skill.stdout);
	const theirs = JSON.parse(gateway.stdout);

	const where = "skills/hebmu-cluster-slurm/scripts/_common.py vs gateway/theta_compute/guard.py + gateway/theta_compute/config.py";
	assert.deepEqual(mine.SBATCH_KEYS, theirs.SBATCH_KEYS, `the allow-list drifted -- ${where}`);
	assert.deepEqual(mine.DEFAULT_PARTITIONS, theirs.DEFAULT_PARTITIONS, `the partition default drifted -- ${where}`);
	const [hours, minutes, seconds] = theirs.DEFAULT_MAX_WALLTIME.split(":").map(Number);
	assert.equal(
		mine.MAX_WALLTIME_SECONDS,
		hours * 3600 + minutes * 60 + seconds,
		`the walltime ceiling drifted -- ${where} (${theirs.DEFAULT_MAX_WALLTIME})`,
	);
	assert.equal(mine.MAX_MEM_MB, theirs.DEFAULT_MAX_MEM_MB, `the mem ceiling drifted -- ${where}`);
	assert.equal(mine.MAX_NTASKS, theirs.DEFAULT_MAX_NTASKS, `the ntasks ceiling drifted -- ${where}`);
	assert.equal(mine.MAX_CPUS_PER_TASK, theirs.DEFAULT_MAX_CPUS_PER_TASK, `the cpus-per-task ceiling drifted -- ${where}`);
	assert.equal(mine.MAX_GPUS, theirs.DEFAULT_MAX_GPUS, `the gpu ceiling drifted -- ${where}`);
});

test("redact: a node-shaped token inside the alias or the runs root is replaced whole, never half-scrubbed", {
	skip: skipReason,
}, () => {
	// The order is load-bearing. The whole secret goes first: a node scrub run
	// before it would turn the token into [node] inside the path, the path's
	// own replace would then miss it, and the home directory would stay in.
	const answer = probe(
		["import json, _common", "print(_common.redact(sys.argv[2], json.loads(sys.argv[3]), ('', '')))"],
		[
			"under /home/stub/cpu5-runs/job-1 via cpu5-gw and nodes cpu[91-93]",
			JSON.stringify({ ssh_host: "cpu5-gw", runs_root: "/home/stub/cpu5-runs" }),
		],
	);
	assert.equal(answer.status, 0, answer.stderr);
	assert.equal(
		answer.stdout.trim(),
		"under [redacted]/job-1 via [redacted] and nodes [node]",
		"a node-shaped secret leaked around the redaction",
	);
});

test("redact: the login name and the host ssh itself would name are redacted, and a common-word login name leaves the rest alone", {
	skip: skipReason,
}, () => {
	const ask = (text, identity) =>
		probe(
			[
				"import json, _common",
				"print(_common.redact(sys.argv[2], json.loads(sys.argv[3]), tuple(json.loads(sys.argv[4]))))",
			],
			[text, JSON.stringify({ ssh_host: "stub-cluster", runs_root: "/home/stub-user/runs" }), JSON.stringify(identity)],
		).stdout.trim();
	const identity = ["stub-user", "stub-gw.internal"];
	// ssh's two shapes: the identity in an auth failure, the host in a reset.
	assert.equal(
		ask("stub-user@stub-gw.internal: Permission denied (publickey).", identity),
		"[redacted]@[redacted]: Permission denied (publickey).",
	);
	assert.equal(ask("Connection reset by stub-gw.internal port 20010", identity), "Connection reset by [redacted] port 20010");
	// The login name sits inside the runs root: replaced whole, never half.
	assert.equal(ask("under /home/stub-user/runs/job-1", identity), "under [redacted]/job-1");
	// A login name that is a common word goes only where ssh writes it.
	assert.equal(
		ask("invalid stub-user id for stub-user@stub-gw.internal", identity),
		"invalid stub-user id for [redacted]@[redacted]",
	);
});

test("the leak sweep learns from the same connection config file the fixed scripts read", { skip: skipReason }, () => {
	// The sweep mirrors the env name and the default path. A rename on one
	// side would leave it learning from a file nobody reads.
	const named = "/tmp/theta-cluster-config-probe.json";
	const scriptReads = (overlay) =>
		probe(["import _common", "print(_common.config_path())"], [], { extraEnv: overlay }).stdout.trim();
	const saved = process.env.THETA_CLUSTER_CONFIG;
	try {
		delete process.env.THETA_CLUSTER_CONFIG;
		assert.equal(clusterConfigFile(), scriptReads({}), "the default connection config file diverged");
		process.env.THETA_CLUSTER_CONFIG = named;
		assert.equal(clusterConfigFile(), scriptReads({ THETA_CLUSTER_CONFIG: named }), "the env name diverged");
	} finally {
		if (saved === undefined) delete process.env.THETA_CLUSTER_CONFIG;
		else process.env.THETA_CLUSTER_CONFIG = saved;
	}
});
