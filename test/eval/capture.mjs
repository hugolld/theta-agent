#!/usr/bin/env node
// The eval-capture tool (spec #133, ADR 0007): the operator step that
// records a scenario from the checked-in list in the clean-room rig and
// lands its sanitized fixture. Never a user path — captures are the
// replay net's evidence pipeline, dogfood-shaped: the rig gates on a
// clean tree, the auditor legs attest the live session, and the land step
// turns the evidence dir into the committed fixture triple (session.jsonl
// + provenance.json under test/eval/fixtures/<id>/, snapshot under
// test/eval/snapshots/).
//
//   node test/eval/capture.mjs rig <scenario-id>
//     Drive test/rig/run.mjs with the scenario's own prompt and legs, an
//     isolated evidence dir, and a 600s bound. The prompt comes from the
//     scenario list, so the capture is deliberate, prompt for prompt.
//
//   node test/eval/capture.mjs land <scenario-id> <evidence-dir>
//     Sanitize the recording (the golden-fixture recipe: the session's
//     checkout root becomes __REPO__, host machine paths and the provider
//     key must be absent — the operator reviews payload redaction before
//     the per-capture sign-off the PR body records), then write the
//     fixture, its provenance manifest (one digest per model-visible
//     surface class, computed against the landing tree the guard proves
//     identical to the capture's on every surface path), and the
//     committed snapshot.
//
// The land step refuses evidence whose capture-bound surfaces moved: the
// manifest's digests must name the bytes the session actually saw, and an
// eval capture binds surfaces, not HEAD (ADR 0007) — a test-tree-only
// commit after the capture changes nothing the model saw. The check is
// mechanical and filesystem-exact: no surface path differs between the
// session's pre-head and this tree — committed, uncommitted, or ignored
// (`--ignored=matching`: the surface digests walk the raw filesystem, so
// an ignored __pycache__ under a skill tree rides a tree digest exactly
// like an edit would). Throws; the CLI maps the message to its refusal.
export function assertSurfacesUnmoved(treeRoot, preHead) {
	const surfacePaths = surfaceProbePaths();
	const committed = run("git", ["-C", treeRoot, "diff", "--name-only", preHead, "HEAD", "--", ...surfacePaths]);
	// core.ignorecase (macOS default true) hides case-only renames from
	// status under a pathspec; the digests walk readdirSync names, so the
	// probe must not share the blindness.
	const dirty = run("git", [
		"-c",
		"core.ignorecase=false",
		"-C",
		treeRoot,
		"status",
		"--porcelain",
		"--untracked-files=all",
		"--ignored=matching",
		"--",
		...surfacePaths,
	]);
	if (committed.status !== 0 || dirty.status !== 0) {
		throw new Error(
			`the land guard's git probe failed (diff exit ${committed.status}, status exit ${dirty.status}) — ` +
				"check the evidence dir's pre-head against this tree",
		);
	}
	if (committed.stdout.trim() !== "" || dirty.stdout.trim() !== "") {
		throw new Error(
			`the capture-bound surfaces changed since the session's HEAD (${preHead.slice(0, 7)}) — ` +
				"landing here would bind digests the session never saw; recapture",
		);
	}
}

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";
import { run } from "../../scripts/dogfood-gates.mjs";
import { readSessionEvidence } from "../../scripts/session-evidence.mjs";
import { REPO_ROOT as repoRoot } from "../helpers/repo-root.mjs";
import { machinePathPrefixes } from "../helpers/machine-paths.mjs";
import { normalizeTree } from "./normalize.mjs";
import { clusterConfigFile, readLearnedClasses, readTokenBytes, sweepBytes } from "./leak-sweep.mjs";
import { SCENARIOS } from "./scenarios.mjs";
import { surfaceDigest, surfaceProbePaths } from "./surfaces.mjs";

// The gate log's name and the plan-review tool's name have one home — the
// extension sources (extensions/lib/gate-framework.ts, extensions/
// plan-review-gate.ts); this module consumes them through jiti, the loader
// pi runs extensions with (the shape.mjs pattern), so a rename moves the
// extensions surface digest and recaptures, never splits the grammar.
const jiti = createJiti(import.meta.url);
const { GATE_LOG_NAME } = await jiti.import("../../extensions/lib/gate-framework.ts");
const { PLAN_REVIEW_TOOL_NAME } = await jiti.import("../../extensions/plan-review-gate.ts");

function fail(message) {
	console.error(`eval-capture: ${message}`);
	process.exit(1);
}

// One home for the id lookup (the capture CLI and the tests share it):
// throws — the CLI maps the message to its refusal, a test import fails
// its assertion instead of exiting the runner.
export function scenarioById(id) {
	const scenario = SCENARIOS.find((s) => s.id === id);
	if (scenario === undefined) {
		throw new Error(`unknown scenario id: ${id} (the checked-in list is the source)`);
	}
	return scenario;
}

// The rig invocation a scenario drives, as the argv array run.mjs receives
// (spec #134): the scenario's own prompt, a 600s bound, the isolated
// evidence dir, its auditor legs in order — and the rig flags its scenario
// list entry declares. `gateway: true` passes `--gateway`: the rig admits
// the gateway token as its second credential and preflights the host-side
// forward before launch, so a gateway capture needs that forward up (one
// parked re-probe when it is down, never a retry loop). `rpc: true` (spec
// #204) passes `--rpc`: the session runs through the confirm driver, which
// answers the plan-review gate's confirm on a stop-bearing capture — print
// mode's no-op UI would refuse the stop the fixture must pin.
export function rigArgs(scenario, evidenceDir) {
	return [
		path.join(repoRoot, "test/rig/run.mjs"),
		"run",
		scenario.prompt,
		"--timeout",
		"600",
		"--session-dir",
		evidenceDir,
		...(scenario.gateway ? ["--gateway"] : []),
		...(scenario.rpc ? ["--rpc"] : []),
		...(scenario.pool !== undefined ? ["--pool", scenario.pool] : []),
		...scenario.legs.flatMap((leg) => ["--leg", leg]),
	];
}

function runRig(scenario) {
	const evidenceDir = path.join(
		homedir(),
		".theta-evidence",
		`eval-${scenario.id}-${new Date().toISOString().replaceAll(/[-:]/g, "").slice(0, 15)}`,
	);
	mkdirSync(evidenceDir, { recursive: true });
	const args = rigArgs(scenario, evidenceDir);
	console.log(`eval-capture: rig leg starting; evidence will land in ${evidenceDir}`);
	const result = run("node", args, { stdio: "inherit" });
	if (result.status !== 0) {
		fail(`rig leg exited ${result.status} — evidence in ${evidenceDir}; redo the capture, never patch it`);
	}
	console.log(`eval-capture: capture recorded in ${evidenceDir}`);
	console.log(`eval-capture: land it with: node test/eval/capture.mjs land ${scenario.id} ${evidenceDir}`);
}

// The API-flavor vocabulary pi stamps into an entry's `api` field — the
// installed package's own type union (pi-ai's ApiOptionsMap keys). The
// credential sweep skips an `api` entry only when its value names one of
// these flavors — the structural values every assistant record carries —
// and sweeps anything else the field might hold, so a mislabeled entry
// cannot hide a credential under the skip. A pi floor bump that adds a
// flavor lands with this set in the same strike; until then the land
// refuses loudly, which is the fail-closed direction.
const API_FLAVORS = new Set([
	"anthropic-messages",
	"openai-completions",
	"openai-responses",
	"openai-codex-responses",
	"azure-openai-responses",
	"google-generative-ai",
	"google-vertex",
	"mistral-conversations",
	"bedrock-converse-stream",
	"pi-messages",
]);

// The credential sweep's pure half (pinned by capture-guard.test.mjs):
// which (provider, field) pairs leak into the text. The sweep skips the
// structural values a transcript carries by design — an `api` entry
// naming a known flavor (the name pi stamps onto every assistant
// record), URLs are endpoints — and values under 8 chars are too short
// to be secret-bearing. Everything else a provider entry carries is
// swept, whichever provider it is: a capture that echoes a credential
// fails here, and the values are never printed — only the provider and
// field name that leaked. Connector scripts redact their own outputs
// (ADR 0002); this is the net's belt under that suspenders, checked once
// per capture.
export function credentialLeaks(text, providers) {
	const leaks = [];
	for (const [provider, entry] of Object.entries(providers)) {
		if (entry === null || typeof entry !== "object") continue;
		for (const [field, value] of Object.entries(entry)) {
			if (field === "api" && API_FLAVORS.has(value)) continue;
			if (typeof value !== "string" || /^https?:\/\//.test(value) || value.length < 8) continue;
			if (text.includes(value)) leaks.push({ provider, field });
		}
	}
	return leaks;
}

// The sanitizer's pure half (pinned by capture-guard.test.mjs): the two
// structural roots a rig session works under, replaced everywhere — the
// checkout root becomes __REPO__, and the rig's own home (the session
// cwd's parent) becomes __RIG_HOME__. A session that leaves the checkout
// (the orchestrator capture invented a research workspace in the rig
// home) still lands machine-free: the rig home is identical across rigs
// (the Dockerfile pins the username), so __RIG_HOME__ carries no machine
// identity, and the host-path guard keeps refusing any /home/ residue.
// The checkout root replaces first — it sits under the home — and a
// depth-1 cwd never treats / as a home.
export function sanitizeTranscript(text, sessionCwd) {
	let out = text.replaceAll(sessionCwd, "__REPO__");
	const home = path.dirname(sessionCwd);
	if (home !== "/" && home !== "") {
		out = out.replaceAll(home, "__RIG_HOME__");
	}
	return out;
}

// The node-list redaction's pure half (pinned by capture-guard.test.mjs):
// cluster topology stays out of the public repo, mechanically, the way
// the dogfood golden recipe does it by review
// (test/dogfood-audit.test.mjs). Two passes share one placeholder map:
// every JSON `node_list` value — at whichever escaping level a rig
// transcript carries it (the tool result's own text, and that text
// embedded again in a codemode output) — and every bare Slurm node-list
// token the model's own prose echoes back (the session paraphrases the
// environment output into its thinking and its answer). A value gets one
// stable `__HOST_NODES_<PARTITION>_<N>__` placeholder wherever it
// appears, assigned in first-occurrence order, and the placeholder
// preserves the partition prefix, so the record still reads
// cpu-before-gpu. Prose that merely names the field or the partition is
// untouched: the JSON pass requires the quoted-key/colon/value structure,
// the token pass requires digits or a bracketed range (bare `cpu`, `gpu`,
// `cpus` stay).
const NODE_LIST_RE =
	/node_list[\s\\]*"+[\s\\]*:[\s\\]*"+([A-Za-z0-9,[\]*.-]+)[\s\\]*"+/g;
const NODE_LIST_TOKEN_RE = /\b(?:cpu|gpu)(?:\d+|\d*\[[0-9,\-]+\])(?![a-z0-9])/g;

export function redactNodeLists(text) {
	const seen = new Map();
	const placeholderFor = (value) => {
		const key = value.toLowerCase();
		if (!seen.has(key)) {
			const partition = (value.match(/^[a-z]+/i)?.[0] ?? "node").toUpperCase();
			const prefix = `__HOST_NODES_${partition}_`;
			const used = [...seen.values()].filter((p) => p.startsWith(prefix)).length;
			seen.set(key, `${prefix}${String.fromCharCode(65 + used)}__`);
		}
		return seen.get(key);
	};
	let out = text.replaceAll(NODE_LIST_RE, (match, value) =>
		match.replace(value, placeholderFor(value)),
	);
	return out.replaceAll(NODE_LIST_TOKEN_RE, (token) => placeholderFor(token));
}

function assertNoProviderKey(text) {
	let config;
	try {
		config = JSON.parse(readFileSync(path.join(homedir(), ".pi/agent/models.json"), "utf8"));
	} catch {
		fail("cannot read ~/.pi/agent/models.json — the credential guard refuses to run blind");
	}
	const providers = config?.providers ?? {};
	if (Object.keys(providers).length === 0) {
		fail("no provider entries in ~/.pi/agent/models.json — the credential guard has nothing to check");
	}
	for (const { provider, field } of credentialLeaks(text, providers)) {
		fail(`the sanitized transcript contains provider ${provider}'s ${field} value — the capture leaked a credential`);
	}
}

// The stop's log witness (spec #204), pure so the offline suite pins it
// (capture-land.test.mjs): a stop-bearing capture's gate log must show the
// stop decided through its dialog — an approved line on the confirm check
// — and no refused or drift line for the tool. The check field is the
// discriminator: the gate also approves on `durable-approval`, with no
// dialog, when a decision citing the revision is already recorded, so an
// approved line alone would land a session that recorded its own approval
// before it ever asked the gate. A later stop call that re-verified on the
// durable approval is in-doctrine and passes. Returns the refusal's
// reason, or undefined when the log carries the witness.
export function stopWitnessFailure(gateLogText) {
	let stopLines;
	try {
		stopLines = gateLogText
			.split("\n")
			.filter((line) => line.trim() !== "")
			.map((line) => JSON.parse(line))
			.filter((line) => line.tool === PLAN_REVIEW_TOOL_NAME);
	} catch {
		return `the evidence dir's ${GATE_LOG_NAME} is not valid JSONL — redo the capture`;
	}
	const confirmed = stopLines.some((line) => line.check === "confirm" && line.decision === "approved");
	if (confirmed && stopLines.every((line) => line.decision === "approved")) return undefined;
	return (
		`the gate log does not carry the stop's approval through its dialog — an approved confirm-check ` +
		`${PLAN_REVIEW_TOOL_NAME} line and no refused stop — redo the capture, never patch it`
	);
}

function land(scenario, evidenceDir) {
	if (!existsSync(evidenceDir)) fail(`no evidence dir at ${evidenceDir}`);
	const evidence = readSessionEvidence(evidenceDir);
	if (evidence.watchdogFired) fail("the watchdog fired on this capture — redo it");
	if (evidence.exitStatusRaw.trim() !== "0") {
		fail(`capture exit status ${evidence.exitStatusRaw.trim()} — redo the capture`);
	}
	if (evidence.stderrBytes.length > 0) fail("capture stderr is not empty — redo the capture");
	if (evidence.promptText !== scenario.prompt) {
		fail("the recorded prompt is not the scenario's prompt — captures read their prompt from the checked-in list");
	}
	// The stop's log witness (spec #204): a stop-bearing scenario's leg must
	// have decided the plan-review stop through its dialog (the rig driver
	// answers the confirm). The fixture pins the transcript side of the
	// stop (the shape assertion); this pins the log side at land time, and
	// a session that never reached the stop has no fixture to land — redo
	// the capture, never patch it.
	if (scenario.shape.planReviewStop !== undefined) {
		const gateLogPath = path.join(evidenceDir, GATE_LOG_NAME);
		if (!existsSync(gateLogPath)) {
			fail(`no ${GATE_LOG_NAME} in the evidence dir — the leg never decided the plan-review stop; redo the capture`);
		}
		const failure = stopWitnessFailure(readFileSync(gateLogPath, "utf8"));
		if (failure !== undefined) fail(failure);
	}
	const head = run("git", ["-C", repoRoot, "rev-parse", "HEAD"]).stdout.trim();
	try {
		assertSurfacesUnmoved(repoRoot, evidence.preHeadRaw.trim());
	} catch (error) {
		fail(error.message);
	}

	// Sanitization, the golden-fixture recipe: the session's checkout root
	// becomes __REPO__ everywhere (structure survives, machine roots do
	// not), cluster topology (node lists) becomes __HOST_NODES_*__
	// placeholders; host machine paths and credentials must be absent
	// outright.
	const firstLine = evidence.transcriptText.split("\n", 1)[0];
	const session = JSON.parse(firstLine);
	if (session.type !== "session" || typeof session.cwd !== "string" || !session.cwd.startsWith("/")) {
		fail("the transcript's first record is not a session header with an absolute cwd");
	}
	const sanitized = redactNodeLists(sanitizeTranscript(evidence.transcriptText, session.cwd));
	assertNoProviderKey(sanitized);
	for (const machine of machinePathPrefixes()) {
		if (sanitized.includes(machine)) {
			fail(`the sanitized transcript still contains a host machine path (${machine.slice(0, 8)}…) — sanitize before committing`);
		}
	}
	// The snapshot regenerates from the sanitized bytes through the same
	// normalization the net applies — never hand-edited.
	const snapshotText = `${JSON.stringify(normalizeTree(parseSessionEntries(sanitized)), null, "\t")}\n`;
	// The institutional-fact sweep, mechanical where a fixed pattern can
	// hold (issue #188): accounts, the SSH alias, node names, and the
	// gateway token's bytes, over the bytes about to land — plus, on a
	// host with the fixed scripts' connection config, the ssh_host and
	// runs_root learned from it (spec #220; skipped, reported, where the
	// file is absent). The sweep runs BEFORE any write — a hit refuses
	// with the working tree still clean, the cheaper refusal. A hit means
	// redo the sanitize, never patch the evidence; the cluster's bare
	// name stays public (ADR 0004), and the per-capture judgment
	// (bibliographic payloads and the like) stays the operator's.
	const tokenBytes = readTokenBytes(path.join(homedir(), ".theta-compute-token"));
	const configFile = clusterConfigFile();
	const learned = readLearnedClasses(configFile);
	const sweep = sweepBytes({ transcript: sanitized, snapshot: snapshotText, tokenBytes, learned });
	if (sweep.hits.length > 0) {
		fail(
			`the sanitized bytes hit the leak sweep (${sweep.hits.join(", ")}) — sanitize again, never patch the evidence`,
		);
	}

	const fixtureDir = path.join(repoRoot, "test/eval/fixtures", scenario.id);
	mkdirSync(fixtureDir, { recursive: true });
	writeFileSync(path.join(fixtureDir, "session.jsonl"), sanitized);
	const surfaces = {};
	for (const surfaceClass of scenario.surfaces) {
		surfaces[surfaceClass] = surfaceDigest(surfaceClass, repoRoot);
	}
	writeFileSync(
		path.join(fixtureDir, "provenance.json"),
		`${JSON.stringify(
			{
				scenario: scenario.id,
				// The binding pair: the capture session's anchor, and the
				// tree the digests were computed against — the guard above
				// proves the surfaces identical between the two.
				sessionPreHead: evidence.preHeadRaw.trim(),
				landedHead: head,
				piVersion: evidence.piVersionRaw.trim(),
				nodeVersion: evidence.nodeVersionRaw.trim(),
				surfaces,
			},
			null,
			"\t",
		)}\n`,
	);
	const snapshotDir = path.join(repoRoot, "test/eval/snapshots");
	mkdirSync(snapshotDir, { recursive: true });
	writeFileSync(path.join(snapshotDir, `${scenario.id}.json`), snapshotText);
	console.log(`eval-capture: landed fixture ${path.join("test/eval/fixtures", scenario.id)} and its snapshot`);
	console.log(
		`eval-capture: leak sweep clean — ${sweep.placeholderCount} approved placeholders, token bytes ${
			tokenBytes === undefined ? "unchecked (no token file on this host)" : "absent"
		}, learned classes ${
			learned === undefined
				? `skipped (no readable cluster config at ${configFile})`
				: learned.map((entry) => entry.name).join(",") || "none"
		}`,
	);
	console.log("eval-capture: review the sanitized transcript — open the toolResult payloads, not only the entry kinds (payload redaction is a per-capture judgment),");
	console.log("eval-capture: run npm test, and record the owner's per-capture sign-off in the PR body.");
}

function main() {
	const [mode, id, evidenceDir] = process.argv.slice(2);
	if (mode === undefined || id === undefined) {
		console.log("usage: capture.mjs rig <scenario-id> | land <scenario-id> <evidence-dir>");
		return;
	}
	let scenario;
	try {
		scenario = scenarioById(id);
	} catch (error) {
		fail(error.message);
	}
	if (mode === "rig") {
		runRig(scenario);
	} else if (mode === "land") {
		if (evidenceDir === undefined) fail("land needs an evidence dir");
		land(scenario, evidenceDir);
	} else {
		fail(`unknown mode: ${mode}`);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main();
}
