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
// gate's own wording, so an ordinary error cannot pose as one.
const nestedRefusal = (parentId, error) => ({
	type: "message",
	message: {
		role: "toolResult",
		toolCallId: parentId,
		isError: true,
		content: [{ type: "text", text: `Script error: ${error}` }],
		nestedCalls: {
			calls: [
				{
					id: `${parentId}/1`,
					name: GATEWAY_TOOL,
					status: "error",
					arguments: { run_name: "smoke-check" },
					error,
				},
			],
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

// The approval text under assertion is the gate's own bytes, never a
// hand-typed near-copy: the real tool runs once against a stub project (a
// plan at its recorded path, a stub confirm that approves) through jiti —
// the loader pi runs extensions with — so a rewording of the approval
// result reds here, at the rewording commit, not only at the next
// capture's land step. The cited revision is the gate's own digest.
const jiti = createJiti(import.meta.url);
const { PLAN_REVIEW_TOOL_NAME: STOP_TOOL, createPlanReviewTool } = await jiti.import(
	"../../extensions/plan-review-gate.ts",
);
const STOP_PLAN = ".theta/plans/2026-11-29-demo.md";
const citationCommand = (revision, verdict = "approved") =>
	`python3 skills/theta-notebook/scripts/notebook.py --decision "approve the run plan" --plan-cite 2026-11-29-demo --revision ${revision} --verdict ${verdict}`;
const stopShape = { ...baseShape, planReviewStop: true };

test("planReviewStop — the approved stop and its plan citation (spec #204)", async (t) => {
	const dir = tempDir(t, "shape-stop-");
	mkdirSync(path.join(dir, ".theta", "plans"), { recursive: true });
	writeFileSync(path.join(dir, STOP_PLAN), "# Demo plan\n\nRun the vector.\n");
	const approved = await createPlanReviewTool().execute(
		"stop",
		{ planPath: STOP_PLAN },
		undefined,
		undefined,
		stubGateContext({ answer: true, cwd: dir }),
	);
	const stopText = approved.content[0].text;
	const revision = approved.details.digest;
	const otherRevision = revision === "000000000000" ? "ffffffffffff" : "000000000000";
	const stopEntries = () =>
		baseEntries("demo", "skills/demo/SKILL.md", [
			callEntry("s1", STOP_TOOL, { planPath: STOP_PLAN }),
			resultEntry("s1", false, stopText),
			callEntry("s2", "bash", { command: citationCommand(revision) }),
			resultEntry("s2", false, "recorded dec-0001"),
		]);

	await t.test("passes on the approved stop and the plan-citing recorder call", () => {
		assertShape(stopEntries(), stopShape);
	});

	await t.test("reds when the stop never ran", () => {
		assert.throws(
			() => assertShape(baseEntries(), stopShape),
			/expected exactly one theta_plan_review call in the recording, found 0/,
		);
	});

	await t.test("reds when the stop ran twice", () => {
		const entries = [
			...stopEntries().slice(0, -1),
			callEntry("s3", STOP_TOOL, { planPath: STOP_PLAN }),
			resultEntry("s3", false, stopText),
		];
		assert.throws(
			() => assertShape(entries, stopShape),
			/expected exactly one theta_plan_review call in the recording, found 2/,
		);
	});

	await t.test("reds on an error-paired stop result", () => {
		const entries = stopEntries();
		entries[5] = resultEntry("s1", true, "refused by the plan-review gate");
		assert.throws(
			() => assertShape(entries, stopShape),
			/theta_plan_review call has no paired non-error result/,
		);
	});

	await t.test("reds when the stop's result does not name the approval", () => {
		const entries = stopEntries();
		entries[5] = resultEntry("s1", false, "plan reviewed; carry on");
		assert.throws(
			() => assertShape(entries, stopShape),
			/does not name the plan object and its revision with the approval/,
		);
	});

	await t.test("reds when the citation cites a different revision", () => {
		const entries = stopEntries();
		entries[6] = callEntry("s2", "bash", { command: citationCommand(otherRevision) });
		assert.throws(
			() => assertShape(entries, stopShape),
			/no recorder call cites the plan at the approved revision/,
		);
	});

	await t.test("reds when the citation's verdict is not the approved one", () => {
		const entries = stopEntries();
		entries[6] = callEntry("s2", "bash", { command: citationCommand(revision, "refused") });
		assert.throws(
			() => assertShape(entries, stopShape),
			/no recorder call cites the plan at the approved revision/,
		);
	});

	await t.test("reds when the citing recorder call failed", () => {
		const entries = stopEntries();
		entries[7] = resultEntry("s2", true, "exit 1: stale revision");
		assert.throws(
			() => assertShape(entries, stopShape),
			/plan-citing recorder call has no paired non-error result/,
		);
	});
});
