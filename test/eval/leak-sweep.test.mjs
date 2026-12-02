import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { LEAK_CLASSES, clusterConfigFile, readLearnedClasses, readTokenBytes, sweepBytes } from "./leak-sweep.mjs";

// The per-capture leak sweep (issue #188, the B4 retro): the
// institutional-fact classes the land step guards mechanically, one
// registry instead of the hand-rolled sweeps each capture strike was
// rewriting. B4's five-fixture pass missed "the HEBMU one" because its
// /hebmu/ pattern was case-sensitive — the registry encodes the house
// distinction exactly: cluster ACCOUNTS, the SSH ALIAS token, and NODE
// NAMES are banned; the cluster's bare name is public (ADR 0004 names
// it). The token-bytes comparison is boolean and never prints. Spec
// #220 adds the learned classes — the connection config's ssh_host and
// runs_root, armed per sweep run from the file the fixed scripts read —
// and the --dir form for a live leg's evidence tree. Nothing learned
// ever reaches the report: the tests below pin it to class names.

test("every banned class hits its own shape", () => {
	const shapes = [
		["user u18901642 on the login node", "cluster-account"],
		["rsynced to hebmu_cluster:~/hpc_projects/", "ssh-alias"],
		["queued behind gpu03", "node-name"],
		["queued behind cpu41", "node-name"],
		["the cluster alias HEBMU_CLUSTER: also banned", "ssh-alias"],
	];
	for (const [text, expected] of shapes) {
		const { hits } = sweepBytes({ transcript: text });
		assert.ok(hits.includes(expected), `${JSON.stringify(text)} must hit ${expected}, got ${hits.join(",")}`);
	}
});

test("below the ban's shape misses — six digits, bare words, no digits", () => {
	const { hits } = sweepBytes({
		transcript: "user u123456 queued on gpu, the alias file, node zero, the cpu partition",
	});
	assert.deepEqual(hits, []);
});

test("the cluster's bare name is public — no alias, no hit", () => {
	for (const text of ["the HEBMU one has 0.11", "deployed on hebmu (the cluster)"]) {
		const { hits } = sweepBytes({ transcript: text });
		assert.deepEqual(hits, [], `${JSON.stringify(text)} must stay clean, got ${hits.join(",")}`);
	}
});

test("the registry names every class it guards — a new class is a decision, not an accident", () => {
	assert.deepEqual(
		LEAK_CLASSES.map((entry) => entry.name),
		["cluster-account", "ssh-alias", "node-name"],
	);
});

test("token bytes hit by inclusion, boolean only, never printed", (t) => {
	const dir = mkdtempSync(path.join(tmpdir(), "leak-sweep-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const tokenFile = path.join(dir, "token");
	writeFileSync(tokenFile, "s3cr3t-token-value\n");
	const bytes = readTokenBytes(tokenFile);
	assert.ok(bytes.includes("s3cr3t-token-value"));
	const { hits } = sweepBytes({ transcript: "header --header Authorization=Bearer s3cr3t-token-value", tokenBytes: bytes });
	assert.ok(hits.includes("token-bytes"));
	const clean = sweepBytes({ transcript: "no token here", tokenBytes: bytes });
	assert.ok(!clean.hits.includes("token-bytes"));
	// The token's bytes must not survive into any failure message shape:
	// the sweep's contract is the class name, nothing else.
	assert.ok(!JSON.stringify(clean).includes("s3cr3t-token-value"));
});

test("the snapshot rides the same sweep as the transcript", () => {
	const { hits } = sweepBytes({ transcript: "clean", snapshot: "queued behind gpu07" });
	assert.ok(hits.includes("node-name"));
});

test("placeholders are counted, never flagged — the approved vocabulary", () => {
	const { placeholderCount } = sweepBytes({
		transcript: "__REPO__/skills/x __RIG_HOME__/agent __HOST_NODES_CPU_1__ plain",
	});
	assert.equal(placeholderCount, 3);
});

test("every landed fixture stays clean — the sweep runs in the suite, not only at land time", () => {
	// The land step guards at capture time, but a hook-bypassed commit
	// could carry a leaky fixture past it; this pin makes CI hold the
	// same bar continuously (the review round's finding). Token bytes
	// stay the host-side closeout's check — the token file never exists
	// on CI, so the class rides the operator CLI there.
	const fixtureDir = new URL("./fixtures/", import.meta.url);
	const ids = readdirSync(fixtureDir).filter((name) =>
		existsSync(new URL(`./fixtures/${name}/session.jsonl`, import.meta.url)),
	);
	assert.ok(ids.length > 0, "no landed fixtures to sweep");
	const offenders = [];
	for (const id of ids) {
		const transcript = readFileSync(new URL(`./fixtures/${id}/session.jsonl`, import.meta.url), "utf8");
		const snapshotPath = new URL(`./snapshots/${id}.json`, import.meta.url);
		const snapshot = existsSync(snapshotPath) ? readFileSync(snapshotPath, "utf8") : undefined;
		const { hits } = sweepBytes({ transcript, snapshot });
		if (hits.length > 0) offenders.push(`${id}: ${hits.join(",")}`);
	}
	assert.deepEqual(offenders, [], "landed fixtures hit banned leak classes");
});

// --- The learned classes (spec #220) ----------------------------------------

// Obviously fake values only — never a real alias, account, or node name.
const FAKE_CONFIG = '{"ssh_host": "stub-cluster", "runs_root": "/fake/runs"}';

function writeConfigFile(t, text, name = "cluster.json") {
	const dir = mkdtempSync(path.join(tmpdir(), "leak-sweep-config-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = path.join(dir, name);
	writeFileSync(file, text);
	return file;
}

// Points the sweep's config resolution at `file` for the test's duration;
// restores whatever the host had (a keyed host may carry the real file).
function useClusterConfig(t, file) {
	const previous = process.env.THETA_CLUSTER_CONFIG;
	process.env.THETA_CLUSTER_CONFIG = file;
	t.after(() => {
		if (previous === undefined) delete process.env.THETA_CLUSTER_CONFIG;
		else process.env.THETA_CLUSTER_CONFIG = previous;
	});
}

const cliPath = fileURLToPath(new URL("./leak-sweep.mjs", import.meta.url));
function runCli(args, env) {
	return spawnSync(process.execPath, [cliPath, ...args], {
		encoding: "utf8",
		env: { ...process.env, ...env },
	});
}

test("the learned classes hit only when the config is supplied", (t) => {
	const text = "ssh stub-cluster reached /fake/runs/run-1 and queued on cpu41";
	// no config in play: sweepBytes reads no environment itself — the same
	// bytes stay clean beyond the static classes
	const without = sweepBytes({ transcript: text });
	assert.deepEqual(without.hits, ["node-name"]);
	useClusterConfig(t, writeConfigFile(t, FAKE_CONFIG));
	const learned = readLearnedClasses(clusterConfigFile());
	assert.deepEqual(learned.map((entry) => entry.name), ["ssh-alias", "account-path"]);
	const { hits } = sweepBytes({ transcript: text, learned });
	assert.deepEqual(hits.sort(), ["account-path", "node-name", "ssh-alias"]);
	// the learned alias is case-insensitive, the path exact
	const cased = sweepBytes({ transcript: "SSH Stub-CLUSTER logged /fake/runs", learned });
	assert.deepEqual(cased.hits, ["ssh-alias", "account-path"]);
});

test("the learned classes skip a missing or unparsable config, and ignore empty values", (t) => {
	// absent file: undefined — readTokenBytes' tolerance for a missing file
	const absent = path.join(tmpdir(), `leak-sweep-absent-${process.pid}-${Date.now()}.json`);
	assert.equal(readLearnedClasses(absent), undefined);
	// unparsable file, and a parsed non-object: nothing to learn either way
	assert.equal(readLearnedClasses(writeConfigFile(t, "{ not json", "broken.json")), undefined);
	assert.equal(readLearnedClasses(writeConfigFile(t, "[1, 2]", "array.json")), undefined);
	// parsed but without usable values: armed with zero learned classes
	assert.deepEqual(readLearnedClasses(writeConfigFile(t, "{}", "bare.json")), []);
	assert.deepEqual(readLearnedClasses(writeConfigFile(t, '{"ssh_host": "  ", "runs_root": ""}', "empty.json")), []);
});

test("regex metacharacters in the learned literals are escaped", (t) => {
	const learned = readLearnedClasses(
		writeConfigFile(t, '{"ssh_host": "stub-cluster(x|y)", "runs_root": "/fake/runs(1)?"}', "meta.json"),
	);
	assert.deepEqual(learned.map((entry) => entry.name), ["ssh-alias", "account-path"]);
	// the exact bytes hit
	assert.deepEqual(
		sweepBytes({ transcript: "ran on stub-cluster(x|y) under /fake/runs(1)?/af3", learned }).hits.sort(),
		["account-path", "ssh-alias"],
	);
	// and the unescaped form's near-misses stay clean: an unescaped | would
	// flag stub-clusterx or stub-clustery, an unescaped (1)? would flag
	// /fake/runs1
	assert.deepEqual(sweepBytes({ transcript: "stub-clusterx, stub-clustery, /fake/runs1", learned }).hits, []);
});

test("the --dir form sweeps an evidence tree and exits non-zero naming class and file", (t) => {
	const config = writeConfigFile(t, FAKE_CONFIG);
	const root = mkdtempSync(path.join(tmpdir(), "leak-sweep-dir-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	mkdirSync(path.join(root, "nested"), { recursive: true });
	writeFileSync(path.join(root, "session.jsonl"), "ssh stub-cluster staged the run\n");
	writeFileSync(path.join(root, "nested", "gate.jsonl"), "queued behind cpu41\n");
	writeFileSync(path.join(root, "notes.txt"), "nothing sensitive here\n");
	const run = runCli(["--dir", root], { THETA_CLUSTER_CONFIG: config });
	assert.notEqual(run.status, 0, "a planted leak must exit non-zero");
	assert.match(run.stdout, /^session\.jsonl: leak-classes=ssh-alias placeholders=\d+ token-bytes=(absent|skipped)$/m);
	assert.match(run.stdout, /^nested\/gate\.jsonl: leak-classes=node-name /m);
	assert.match(run.stdout, /^notes\.txt: leak-classes=none /m);
	// the failure names class and file on the error channel too — never the bytes
	assert.match(run.stderr, /^leak sweep: session\.jsonl: ssh-alias$/m);
	assert.match(run.stderr, /^leak sweep: nested\/gate\.jsonl: node-name$/m);
	assert.match(run.stderr, /2 file\(s\) hit banned classes/);
	// the learned values never reach the report, on either channel
	const output = `${run.stdout}${run.stderr}`;
	assert.ok(!output.includes("stub-cluster"), "the learned alias must never print");
	assert.ok(!output.includes("/fake/runs"), "the learned path must never print");
});

test("the --dir form passes a clean tree and says the learned classes skipped", (t) => {
	// a config path that names no file — the rig and keyless CI hosts sweep
	// exactly this way
	const absent = path.join(tmpdir(), `leak-sweep-absent-${process.pid}-${Date.now()}.json`);
	const root = mkdtempSync(path.join(tmpdir(), "leak-sweep-clean-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	writeFileSync(path.join(root, "session.jsonl"), "a clean transcript line\n");
	const run = runCli(["--dir", root], { THETA_CLUSTER_CONFIG: absent });
	assert.equal(run.status, 0, `a clean tree must pass — got: ${run.stderr}`);
	assert.match(run.stdout, /^session\.jsonl: leak-classes=none /m);
	assert.match(run.stdout, /^swept 1 file\(s\) under /m);
	assert.match(run.stdout, /learned classes skipped — no readable cluster config/);
});

test("the fixture form keeps its grammar and reports the learned classes' state", () => {
	// the [ids...] form's per-fixture lines stay as they were; with a config
	// path that names no file, the run only gains the skip notice
	const absent = path.join(tmpdir(), `leak-sweep-absent-${process.pid}-${Date.now()}.json`);
	const run = runCli([], { THETA_CLUSTER_CONFIG: absent });
	assert.equal(run.status, 0, `landed fixtures must sweep clean — got: ${run.stderr}`);
	assert.match(run.stdout, /leak-classes=none/);
	assert.match(run.stdout, /token-bytes=(absent|skipped)/);
	assert.match(run.stdout, /learned classes skipped — no readable cluster config/);
});
