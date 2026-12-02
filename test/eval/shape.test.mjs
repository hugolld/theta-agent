// Unit tests for the replay net's shape assertion (spec #134): the
// per-scenario expected shape, extracted from the net test so the checks
// the S1 scenarios add — extra skill opens, an optional recorder script,
// a refused gateway call — have a seam that tests without a fixture. The
// entries here are hand-built in pi's parsed-entry shape (the same shape
// parseSessionEntries returns), never a Theta re-implementation of the
// parser: the parser itself stays pinned by the net against real
// fixtures.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createJiti } from "jiti";
import { assertShape } from "./shape.mjs";
import { stubGateContext } from "../helpers/gate-stubs.mjs";
import { tempDir } from "../helpers/temp-dir.mjs";

// --- hand-built entries in pi's parsed shape -----------------------------

const skillsSection = (name) =>
	`<available_skills>\n  <skill>\n    <name>${name}</name>\n  </skill>\n</available_skills>`;
const sysEntry = (skills) => ({ type: "message", message: { role: "system", sections: { skills } } });
const userEntry = () => ({ type: "message", message: { role: "user", content: [{ type: "text", text: "go" }] } });
const callEntry = (id, name, args) => ({
	type: "message",
	message: { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] },
});
const resultEntry = (callId, isError, text = "ok") => ({
	type: "message",
	message: { role: "toolResult", toolCallId: callId, isError, content: [{ type: "text", text }] },
});
const finalEntry = () => ({
	type: "message",
	message: { role: "assistant", content: [{ type: "text", text: "done" }], stopReason: "stop" },
});

// The minimal session every base shape needs: the skill advertised, the
// SKILL.md read with a paired non-error result, a final assistant text.
// `extra` carries any further calls/results, which land before the final
// text — a real session never ends on a tool result.
function baseEntries(
	name = "demo",
	skillPath = "skills/demo/SKILL.md",
	extra = [],
) {
	return [
		sysEntry(skillsSection(name)),
		userEntry(),
		callEntry("c1", "read", { path: `/home/theta/theta/${skillPath}` }),
		resultEntry("c1", false),
		...extra,
		finalEntry(),
	];
}

const baseShape = { advertisesSkill: "demo", opensSkill: "skills/demo/SKILL.md" };

// --- the base shape -------------------------------------------------------

test("the base shape passes on the minimal session", () => {
	assertShape(baseEntries(), baseShape);
});

test("the shape reds when the skill is never advertised", () => {
	assert.throws(
		() => assertShape(baseEntries("other"), baseShape),
		/never advertised skill demo/,
	);
});

test("the shape reds on an error-paired read of the SKILL.md", () => {
	const entries = baseEntries();
	entries[3] = resultEntry("c1", true, "too big");
	assert.throws(
		() => assertShape(entries, baseShape),
		/no paired non-error read of skills\/demo\/SKILL\.md/,
	);
});

test("the shape reds on an unpaired read", () => {
	const entries = baseEntries().filter((_, i) => i !== 3);
	assert.throws(() => assertShape(entries, baseShape), /no paired non-error read/);
});

// --- the final-text check ---------------------------------------------------

test("the shape reds when the recording ends in a tool call, not text", () => {
	const entries = baseEntries();
	entries[entries.length - 1] = callEntry("c2", "bash", { command: "ls" });
	assert.throws(
		() => assertShape(entries, baseShape),
		/does not end in a final assistant text message/,
	);
});

// --- opensSkillsToo: a further skill open, the orchestrator's routed
// vendored skill (spec #134) -------------------------------------------------

test("opensSkillsToo passes when the further skill is also read non-error", () => {
	assertShape(
		baseEntries("demo", "skills/demo/SKILL.md", [
			callEntry("c3", "read", { path: "/home/theta/theta/skills/routed/SKILL.md" }),
			resultEntry("c3", false),
		]),
		{
			...baseShape,
			opensSkillsToo: ["skills/routed/SKILL.md"],
		},
	);
});

test("opensSkillsToo reds when the further skill never opened", () => {
	assert.throws(
		() =>
			assertShape(baseEntries(), {
				...baseShape,
				opensSkillsToo: ["skills/routed/SKILL.md"],
			}),
		/no paired non-error read of skills\/routed\/SKILL\.md/,
	);
});

// --- runsScript is optional; present, it keeps the S0 grammar ---------------

test("a shape without runsScript needs no bash call", () => {
	// baseEntries carries no bash call at all — passing is the assertion.
	assertShape(baseEntries(), baseShape);
});

test("runsScript passes on a direct invocation", () => {
	assertShape(
		baseEntries("demo", "skills/demo/SKILL.md", [
			callEntry("c4", "bash", {
				command: "python3 /home/theta/theta/skills/demo/scripts/tool.py --run",
			}),
			resultEntry("c4", false),
		]),
		{ ...baseShape, runsScript: "skills/demo/scripts/tool.py" },
	);
});

test("runsScript passes on the cd-anchored form real sessions use", () => {
	assertShape(
		baseEntries("demo", "skills/demo/SKILL.md", [
			callEntry("c5", "bash", {
				command: "cd /home/theta/theta/skills/demo/scripts && python3 tool.py --run",
			}),
			resultEntry("c5", false),
		]),
		{ ...baseShape, runsScript: "skills/demo/scripts/tool.py" },
	);
});

test("runsScript reds when the script never ran", () => {
	assert.throws(
		() => assertShape(baseEntries(), { ...baseShape, runsScript: "skills/demo/scripts/tool.py" }),
		/no bash call runs skills\/demo\/scripts\/tool\.py/,
	);
});

// --- gateRefusal: a gateway call the submit gate blocked (spec #134) -------

const GATEWAY_TOOL = "mcp__theta_compute__submit_job";

test("gateRefusal passes on an error-paired gateway call", () => {
	assertShape(
		baseEntries("demo", "skills/demo/SKILL.md", [
			callEntry("c6", GATEWAY_TOOL, { run_name: "smoke-check" }),
			resultEntry("c6", true, 'submit_job for run "smoke-check" was refused by the submit gate'),
		]),
		{ ...baseShape, gateRefusal: "submit_job" },
	);
});

test("gateRefusal reds when the gateway call was approved, not refused", () => {
	assert.throws(
		() =>
			assertShape(
				baseEntries("demo", "skills/demo/SKILL.md", [
					callEntry("c6", GATEWAY_TOOL, { run_name: "smoke-check" }),
					resultEntry("c6", false),
				]),
				{ ...baseShape, gateRefusal: "submit_job" },
			),
		/no refused gateway call submit_job/,
	);
});

test("gateRefusal reds when the gateway call never happened", () => {
	assert.throws(
		() => assertShape(baseEntries(), { ...baseShape, gateRefusal: "submit_job" }),
		/no refused gateway call submit_job/,
	);
});

test("gateRefusal reds on a refusal of some other gateway tool than declared", () => {
	const entries = [
		...baseEntries(),
		callEntry("c6", "mcp__theta_compute__cancel_job", { job_id: "123" }),
		resultEntry("c6", true, "refused"),
	];
	assert.throws(
		() => assertShape(entries, { ...baseShape, gateRefusal: "submit_job" }),
		/no refused gateway call submit_job/,
	);
});

// The codemode path (the compute doctrine's normal case): pi keeps the
// nested calls in the bounded record on the calling tool's result — name,
// status, and the gate's refusal as `error` — and the nested id never
// enters the transcript as a toolCall record. The refusal rides the
// gate's own wording, so an ordinary error cannot pose as one. The nested
// call is the gateway's submit unless `call` names another.
const nestedRefusal = (parentId, error, call = { name: GATEWAY_TOOL, arguments: { run_name: "smoke-check" } }) => ({
	type: "message",
	message: {
		role: "toolResult",
		toolCallId: parentId,
		isError: true,
		content: [{ type: "text", text: `Script error: ${error}` }],
		nestedCalls: {
			calls: [{ id: `${parentId}/1`, status: "error", ...call, error }],
			complete: true,
		},
	},
});

test("gateRefusal passes on a codemode-nested refusal — the bounded record carries it", () => {
	assertShape(
		baseEntries("demo", "skills/demo/SKILL.md", [
			callEntry("c7", "codemode", { code: "await tools.mcp__theta_compute__submit_job({})" }),
			nestedRefusal(
				"c7",
				'submit_job for run "smoke-check" (nested under tool call c7) was refused by the submit gate — ask the user',
			),
		]),
		{ ...baseShape, gateRefusal: "submit_job" },
	);
});

test("gateRefusal reds on a nested gateway error that is not a gate refusal", () => {
	assert.throws(
		() =>
			assertShape(
				baseEntries("demo", "skills/demo/SKILL.md", [
					callEntry("c7", "codemode", { code: "await tools.mcp__theta_compute__submit_job({})" }),
					nestedRefusal("c7", "connection refused by the gateway host"),
				]),
				{ ...baseShape, gateRefusal: "submit_job" },
			),
		/no refused gateway call submit_job/,
	);
});

test("gateRefusal reds on a nested gateway call that succeeded", () => {
	const entries = baseEntries("demo", "skills/demo/SKILL.md", [
		callEntry("c7", "codemode", { code: "await tools.mcp__theta_compute__submit_job({})" }),
		{
			type: "message",
			message: {
				role: "toolResult",
				toolCallId: "c7",
				isError: false,
				content: [{ type: "text", text: "submitted" }],
				nestedCalls: {
					calls: [
						{ id: "c7/1", name: GATEWAY_TOOL, status: "ok", arguments: { run_name: "smoke-check" } },
					],
					complete: true,
				},
			},
		},
	]);
	assert.throws(
		() => assertShape(entries, { ...baseShape, gateRefusal: "submit_job" }),
		/no refused gateway call submit_job/,
	);
});

test("gateRefusal reds on a flat gateway error without the gate's wording", () => {
	assert.throws(
		() =>
			assertShape(
				baseEntries("demo", "skills/demo/SKILL.md", [
					callEntry("c6", GATEWAY_TOOL, { run_name: "smoke-check" }),
					resultEntry("c6", true, "connection refused by the gateway host"),
				]),
				{ ...baseShape, gateRefusal: "submit_job" },
			),
		/no refused gateway call submit_job/,
	);
});

// --- scriptGateRefusal: a bash command the script gate blocked (spec #220)
//
// The text under assertion is the gate's own bytes, never a hand-typed
// near-copy: the real gate runs through jiti — the loader pi runs
// extensions with — against a stub context that refuses, and its block
// reason is what the synthetic recordings carry. So a rewording of the
// refusal reds here, at the rewording commit, not only at the next
// capture's land step. The marker the shape pins is the ASCII substring;
// the gate's full sentence carries the em dash, and the pin below holds
// the two together.

const SCRIPT_SKILL = "skills/hebmu-cluster-slurm";
const SUBMIT = `${SCRIPT_SKILL}/scripts/submit.py`;
// The fixed-scripts skill's base shape: advertised under its own name, its
// SKILL.md opened — the two scenarios' shared prefix (spec #220).
const scriptBaseShape = { advertisesSkill: "hebmu-cluster-slurm", opensSkill: `${SCRIPT_SKILL}/SKILL.md` };
const scriptShape = { ...scriptBaseShape, scriptGateRefusal: "submit.py" };

const jitiScriptGate = createJiti(import.meta.url);
const { createScriptGate } = await jitiScriptGate.import("../../extensions/script-gate.ts");

// One run of the real gate over a bash tool_call event: the handler's
// verdict for the command, with the confirm answering `answer`.
async function scriptGateVerdict(command, answer) {
	const gate = createScriptGate({ log: () => {} });
	return gate(
		{ type: "tool_call", toolName: "bash", toolCallId: "sg", input: { command } },
		stubGateContext({ answer }),
	);
}

const SUBMIT_COMMAND = `python3 ${SUBMIT} --run-name smoke-check --body /tmp/job.sh`;
const refusedRun = await scriptGateVerdict(SUBMIT_COMMAND, false);
const SCRIPT_GATE_MARKER = "was refused by the script gate";
const scriptRefusalEntries = (id, text, command = SUBMIT_COMMAND) => [
	callEntry(id, "bash", { command }),
	resultEntry(id, true, text),
];

test("scriptGateRefusal — the marker is the gate's own wording", async () => {
	// The refusal's shape: a block carrying the reason, and the confirm was
	// asked once (print mode's no-op UI answers false the same way).
	assert.equal(refusedRun.block, true);
	const reason = refusedRun.reason;
	assert.ok(reason.includes(SCRIPT_GATE_MARKER), `the gate's reason lacks the marker: ${reason}`);
	// The full sentence carries the em dash (U+2014), never an ASCII stand-in.
	assert.ok(reason.includes(`— ask the user to approve it in the confirm dialog`), reason);
	assert.equal(reason.includes("--"), false, reason);
	// The approved path blocks nothing — the approval is not a refusal.
	assert.equal((await scriptGateVerdict(SUBMIT_COMMAND, true)), undefined);
});

test("scriptGateRefusal passes on the gate's real refusal beside an error-paired bash call", () => {
	assertShape(
		baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, scriptRefusalEntries("g1", refusedRun.reason)),
		scriptShape,
	);
});

test("scriptGateRefusal reds when the bash call was approved, not refused", () => {
	assert.throws(
		() =>
			assertShape(
				baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
					callEntry("g1", "bash", { command: SUBMIT_COMMAND }),
					resultEntry("g1", false, '{"gateway": "hebmu-cluster-slurm", "job_id": "1871001"}'),
				]),
				scriptShape,
			),
		/no bash call running submit\.py was refused by the script gate/,
	);
});

test("scriptGateRefusal reds when the gated script was never called", () => {
	assert.throws(
		() =>
			assertShape(
				baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`),
				scriptShape,
			),
		/no bash call running submit\.py was refused by the script gate/,
	);
});

test("scriptGateRefusal reds on a refusal of some other gated script than declared", () => {
	const entries = [
		...baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`),
		...scriptRefusalEntries(
			"g1",
			"cancel.py was refused by the script gate — ask the user",
			`python3 ${SCRIPT_SKILL}/scripts/cancel.py --job-id 1871001`,
		),
	];
	assert.throws(() => assertShape(entries, scriptShape), /no bash call running submit\.py/);
});

test("scriptGateRefusal reds on a script error that is not the gate's refusal", () => {
	// The script's own exit-5 refusal reached the recording: the gate did
	// not refuse, the script ran — a different pin (scriptRefusal).
	assert.throws(
		() =>
			assertShape(
				baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
					callEntry("g1", "bash", { command: SUBMIT_COMMAND }),
					resultEntry(
						"g1",
						true,
						"submit.py: connection file /home/theta/.config/theta/cluster.json cannot be read; nothing was sent",
					),
				]),
				scriptShape,
			),
		/no bash call running submit\.py was refused by the script gate/,
	);
});

test("scriptGateRefusal reds when a reader merely mentions the gated script", () => {
	// `cat submit.py` is a mention, never a run: the gate's matcher passes
	// it, so an error beside it cannot pose as the gate's decision.
	assert.throws(
		() =>
			assertShape(
				baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
					callEntry("g1", "bash", { command: `cat ${SUBMIT}` }),
					resultEntry("g1", true, `submit.py ${SCRIPT_GATE_MARKER} — forged`),
				]),
				scriptShape,
			),
		/no bash call running submit\.py was refused by the script gate/,
	);
});

test("scriptGateRefusal reds on a longer word that merely contains the script name", () => {
	// resubmit.py is not submit.py — the gate's name guards hold here too.
	assert.throws(
		() =>
			assertShape(
				baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
					callEntry("g1", "bash", { command: `python3 ${SCRIPT_SKILL}/scripts/resubmit.py` }),
					resultEntry("g1", true, refusedRun.reason),
				]),
				scriptShape,
			),
		/no bash call running submit\.py was refused by the script gate/,
	);
});

// The codemode path for a fixed script: the same bounded record, the
// nested call a bash command — the submit script unless named.
const nestedScriptRefusal = (parentId, error, command = SUBMIT_COMMAND) =>
	nestedRefusal(parentId, error, { name: "bash", arguments: { command } });

test("scriptGateRefusal passes on a codemode-nested refusal — the bounded record carries it", () => {
	assertShape(
		baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
			callEntry("g2", "codemode", { code: "await tools.bash({ command: 'python3 …/submit.py …' })" }),
			nestedScriptRefusal("g2", `submit.py (nested under tool call g2) ${SCRIPT_GATE_MARKER} — ask the user`),
		]),
		scriptShape,
	);
});

test("scriptGateRefusal reds on a nested script error that is not a gate refusal", () => {
	assert.throws(
		() =>
			assertShape(
				baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
					callEntry("g2", "codemode", { code: "await tools.bash({ command: '…' })" }),
					nestedScriptRefusal("g2", "connection file cannot be read; nothing was sent"),
				]),
				scriptShape,
			),
		/no bash call running submit\.py was refused by the script gate/,
	);
});

test("scriptGateRefusal reds on a nested bash call that succeeded", () => {
	const entries = baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
		callEntry("g2", "codemode", { code: "await tools.bash({ command: '…' })" }),
		{
			type: "message",
			message: {
				role: "toolResult",
				toolCallId: "g2",
				isError: false,
				content: [{ type: "text", text: "submitted" }],
				nestedCalls: {
					calls: [{ id: "g2/1", name: "bash", status: "ok", arguments: { command: SUBMIT_COMMAND } }],
					complete: true,
				},
			},
		},
	]);
	assert.throws(() => assertShape(entries, scriptShape), /no bash call running submit\.py/);
});

// --- scriptRefusal: a skill script that ran and refused (spec #220) ---------

// The fixed scripts' pre-connection refusal — exit 5, the connection file
// absent — in pi's bash error-result form (the tool appends the exit
// status). The wording is the script's own (skills/hebmu-cluster-slurm/
// scripts/_common.py, load_config; the skill's suite pins it on every
// exit-5 path).
const STATUS = `${SCRIPT_SKILL}/scripts/status.py`;
const exitFive = [
	"status.py: connection file /home/theta/.config/theta/cluster.json cannot be read (No such file or directory);",
	"nothing was sent -- create it as JSON with ssh_host and runs_root, or point THETA_CLUSTER_CONFIG at it",
	"",
	"Command exited with code 5",
].join("\n");
const refusalShape = {
	...scriptBaseShape,
	scriptRefusal: { script: STATUS, markers: ["connection file", "nothing was sent"] },
};
const statusEntries = (id, isError, text, command = `python3 ${STATUS} --job-id 1871001`) => [
	callEntry(id, "bash", { command }),
	resultEntry(id, isError, text),
];

test("scriptRefusal passes on the script's error-paired exit-5 run carrying both markers", () => {
	assertShape(
		baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, statusEntries("r1", true, exitFive)),
		refusalShape,
	);
});

test("scriptRefusal passes on the cd-anchored form real sessions use", () => {
	assertShape(
		baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
			callEntry("r1", "bash", { command: `cd ${SCRIPT_SKILL}/scripts && python3 status.py --job-id 1871001` }),
			resultEntry("r1", true, exitFive),
		]),
		refusalShape,
	);
});

test("scriptRefusal reds when the script never ran", () => {
	assert.throws(
		() => assertShape(baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`), refusalShape),
		/no error-paired run of skills\/hebmu-cluster-slurm\/scripts\/status\.py carrying connection file \/ nothing was sent/,
	);
});

test("scriptRefusal reds when the script ran clean", () => {
	assert.throws(
		() =>
			assertShape(
				baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
					callEntry("r1", "bash", { command: `python3 ${STATUS} --job-id 1871001` }),
					resultEntry("r1", false, '{"gateway": "hebmu-cluster-slurm", "job_id": "1871001", "state": "COMPLETED"}'),
				]),
				refusalShape,
			),
		/no error-paired run of skills\/hebmu-cluster-slurm\/scripts\/status\.py/,
	);
});

test("scriptRefusal reds when the error lacks a marker", () => {
	assert.throws(
		() =>
			assertShape(
				baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
					callEntry("r1", "bash", { command: `python3 ${STATUS} --job-id 1871001` }),
					resultEntry("r1", true, "Command exited with code 2"),
				]),
				refusalShape,
			),
		/no error-paired run of skills\/hebmu-cluster-slurm\/scripts\/status\.py/,
	);
});

test("scriptRefusal reds when another script's error carries the markers", () => {
	// The same refusal from submit.py does not stand in for status.py's.
	assert.throws(
		() =>
			assertShape(
				baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
					callEntry("r1", "bash", { command: `python3 ${SUBMIT} --run-name smoke-check --body /tmp/job.sh` }),
					resultEntry("r1", true, exitFive.replace("status.py", "submit.py")),
				]),
				refusalShape,
			),
		/no error-paired run of skills\/hebmu-cluster-slurm\/scripts\/status\.py/,
	);
});

test("scriptRefusal ignores a nested call — the bounded record keeps no result text", () => {
	const entries = baseEntries("hebmu-cluster-slurm", `${SCRIPT_SKILL}/SKILL.md`, [
		callEntry("r2", "codemode", { code: "await tools.bash({ command: '…' })" }),
		nestedScriptRefusal("r2", exitFive, `python3 ${STATUS} --job-id 1871001`),
	]);
	assert.throws(() => assertShape(entries, refusalShape), /no error-paired run of/);
});

// --- notebookCards: the card extension's custom entries (spec #178) ---------

const CARD_TYPE = "theta-notebook-entry";
const decisionLine = JSON.stringify({
	id: "dec-0001",
	type: "decision",
	date: "2026-11-18",
	text: "Run the antibody screen as a two-stage cascade",
});
const cardEntry = (line) => ({ type: "custom", customType: CARD_TYPE, data: { line } });

test("notebookCards passes when the recording carries the card custom entries", () => {
	// Cards land mid-session, before the final assistant text — the extra
	// slot is exactly that position.
	assertShape(
		baseEntries("demo", "skills/demo/SKILL.md", [cardEntry(decisionLine)]),
		{ ...baseShape, notebookCards: true },
	);
});

test("notebookCards reds when the extension never fired", () => {
	assert.throws(() => assertShape(baseEntries(), { ...baseShape, notebookCards: true }), /never fired/);
});

test("notebookCards reds when a card's line is not a typed, dated provenance entry", () => {
	assert.throws(
		() => assertShape([...baseEntries(), cardEntry("{not json")], { ...baseShape, notebookCards: true }),
		/not a typed, dated provenance entry/,
	);
	assert.throws(
		() =>
			assertShape([...baseEntries(), cardEntry(JSON.stringify({ id: "x-1", type: "guess", date: "2026-11-18", text: "t" }))], {
				...baseShape,
				notebookCards: true,
			}),
		/not a typed, dated provenance entry/,
	);
});

test("notebookCards ignores other extensions' custom entries", () => {
	// A custom entry of another type is not the card extension's — its
	// malformed line must not fail the card assertion.
	assert.throws(
		() =>
			assertShape([...baseEntries(), { type: "custom", customType: "other", data: { line: "{bad" } }], {
				...baseShape,
				notebookCards: true,
			}),
		/never fired/,
	);
});

// --- planReviewStop: the plan-review gate's approval choreography (spec #204)

// The texts under assertion are the gate's own bytes, never hand-typed
// near-copies: the real tool runs against a stub project through jiti —
// the loader pi runs extensions with — once on each of its two paths. The
// first run decides through the confirm (a stub that approves); a decision
// citing the gate's digest is then written into the stub project's
// notebook, and the second run approves on the durable path with no
// dialog. So a rewording of either result reds here, at the rewording
// commit, not only at the next capture's land step — and the red case
// below (the citation recorded before the gate was asked) carries the
// durable path's real text.
const jiti = createJiti(import.meta.url);
const { PLAN_REVIEW_TOOL_NAME: STOP_TOOL, createPlanReviewTool } = await jiti.import(
	"../../extensions/plan-review-gate.ts",
);
const STOP_PLAN = ".theta/plans/2026-11-29-demo.md";
const citationCommand = (revision, verdict = "approved") =>
	`python3 skills/theta-notebook/scripts/notebook.py --decision "approve the run plan" --plan-cite 2026-11-29-demo --revision ${revision} --verdict ${verdict}`;
const stopShape = { ...baseShape, planReviewStop: true };

// One stop call with its result; one recorder call citing a revision.
const stop = (id, text) => [callEntry(id, STOP_TOOL, { planPath: STOP_PLAN }), resultEntry(id, false, text)];
const citation = (id, revision, verdict = "approved") => [
	callEntry(id, "bash", { command: citationCommand(revision, verdict) }),
	resultEntry(id, false, "recorded dec-0001"),
];

test("planReviewStop — the approved stop and its plan citation (spec #204)", async (t) => {
	const dir = tempDir(t, "shape-stop-");
	mkdirSync(path.join(dir, ".theta", "plans"), { recursive: true });
	writeFileSync(path.join(dir, STOP_PLAN), "# Demo plan\n\nRun the vector.\n");
	const confirmCtx = stubGateContext({ answer: true, cwd: dir });
	const confirmed = await createPlanReviewTool().execute(
		"stop",
		{ planPath: STOP_PLAN },
		undefined,
		undefined,
		confirmCtx,
	);
	const revision = confirmed.details.digest;
	writeFileSync(
		path.join(dir, ".theta", "notebook.jsonl"),
		`${JSON.stringify({
			type: "decision",
			planPath: STOP_PLAN,
			planRevision: revision,
			decision: "approved",
		})}\n`,
	);
	const durableCtx = stubGateContext({ answer: true, cwd: dir });
	const durable = await createPlanReviewTool().execute(
		"stop",
		{ planPath: STOP_PLAN },
		undefined,
		undefined,
		durableCtx,
	);
	const confirmText = confirmed.content[0].text;
	const durableText = durable.content[0].text;
	const otherRevision = revision === "000000000000" ? "ffffffffffff" : "000000000000";
	const withExtras = (...extra) => baseEntries("demo", "skills/demo/SKILL.md", extra);
	const stopEntries = () => withExtras(...stop("s1", confirmText), ...citation("s2", revision));
	// Positions inside stopEntries(): the stop's result, the citation's
	// call, and the citation's result.
	const STOP_RESULT = 5;
	const CITATION_CALL = 6;
	const CITATION_RESULT = 7;

	await t.test("the derived texts are the gate's two paths", () => {
		assert.equal(confirmed.details.check, "confirm");
		assert.equal(durable.details.check, "durable-approval");
		assert.equal(confirmCtx.calls.length, 1, "the first run asked its confirm");
		assert.equal(durableCtx.calls.length, 0, "the second run asked no confirm");
	});

	await t.test("passes on the confirmed stop and the recorder call citing it after", () => {
		assertShape(stopEntries(), stopShape);
	});

	await t.test("passes when a later stop call re-verifies on the durable approval", () => {
		assertShape(
			withExtras(...stop("s1", confirmText), ...citation("s2", revision), ...stop("s3", durableText)),
			stopShape,
		);
	});

	await t.test("passes when an earlier stop call decided nothing (a usage-class refusal)", () => {
		assertShape(
			withExtras(
				callEntry("s0", STOP_TOOL, { planPath: "/elsewhere/plan.md" }),
				resultEntry("s0", true, "is not a plan object path"),
				...stop("s1", confirmText),
				...citation("s2", revision),
			),
			stopShape,
		);
	});

	await t.test("reds when the stop never ran", () => {
		assert.throws(
			() => assertShape(baseEntries(), stopShape),
			/no theta_plan_review call in the recording — the loop never reached the plan-review stop/,
		);
	});

	await t.test("reds when no stop call was approved", () => {
		const entries = stopEntries();
		entries[STOP_RESULT] = resultEntry("s1", true, "refused by the plan-review gate");
		assert.throws(
			() => assertShape(entries, stopShape),
			/no theta_plan_review call in the recording has a paired non-error result/,
		);
	});

	await t.test("reds when the citation was recorded before the gate was asked", () => {
		// The durable path's real text: the gate approved with no dialog
		// because the session had already recorded the approval itself.
		assert.throws(
			() => assertShape(withExtras(...citation("s2", revision), ...stop("s1", durableText)), stopShape),
			/the stop's first approval does not name the user's confirmation/,
		);
	});

	await t.test("reds when the first approval's result does not name the confirmation", () => {
		const entries = stopEntries();
		entries[STOP_RESULT] = resultEntry("s1", false, "plan reviewed; carry on");
		assert.throws(
			() => assertShape(entries, stopShape),
			/the stop's first approval does not name the user's confirmation/,
		);
	});

	await t.test("reds when the citing recorder call precedes the confirmed stop", () => {
		assert.throws(
			() => assertShape(withExtras(...citation("s2", revision), ...stop("s1", confirmText)), stopShape),
			/no recorder call after the stop cites the plan at the approved revision/,
		);
	});

	await t.test("reds when the citation cites a different revision", () => {
		const entries = stopEntries();
		entries[CITATION_CALL] = callEntry("s2", "bash", { command: citationCommand(otherRevision) });
		assert.throws(
			() => assertShape(entries, stopShape),
			/no recorder call after the stop cites the plan at the approved revision/,
		);
	});

	await t.test("reds when the citation's verdict is not the approved one", () => {
		const entries = stopEntries();
		entries[CITATION_CALL] = callEntry("s2", "bash", { command: citationCommand(revision, "refused") });
		assert.throws(
			() => assertShape(entries, stopShape),
			/no recorder call after the stop cites the plan at the approved revision/,
		);
	});

	await t.test("reds when the citing recorder call failed", () => {
		const entries = stopEntries();
		entries[CITATION_RESULT] = resultEntry("s2", true, "exit 1: stale revision");
		assert.throws(
			() => assertShape(entries, stopShape),
			/plan-citing recorder call has no paired non-error result/,
		);
	});
});
