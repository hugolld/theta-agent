// The replay net's shape assertion (spec #133, generalized by #134): the
// scenario's expected session shape, checked structurally against a
// parsed recording. The base shape — the skill advertised, its SKILL.md
// opened with a paired non-error read, the session ended in final
// assistant text — is every scenario's; the optional fields add what a
// scenario declares:
//
//   opensSkillsToo  further skill opens, each with a paired non-error
//                   read — the orchestrator's routed vendored skill
//   runsScript      a bash invocation of a skill script (the S0 grammar:
//                   the path named in full, or the cd-anchored form real
//                   sessions use)
//   gateRefusal     a gateway tool call the submit gate blocked. Print
//                   mode answers no confirms, so the refusal is
//                   deterministic and no job can be created. Two paths
//                   carry it: the flat call's error-paired result, or —
//                   the compute doctrine's normal case — a codemode
//                   script's nested call, whose refusal pi records in the
//                   bounded record on the calling tool's result. Either
//                   way the gate's own wording marks it: an error alone
//                   cannot tell the gate's refusal from a gateway or
//                   server error, and this scenario pins the extension's
//                   user-facing strings.
//   scriptGateRefusal  the script gate's refusal (spec #220): a bash call
//                   naming the declared fixed script (the gate's own
//                   matcher decides what names a run — a reader's mention
//                   is not one), blocked before the script runs. The same
//                   two paths and the same discipline as gateRefusal: the
//                   gate's own wording in an error result, so the script's
//                   own exit cannot pose as the gate's decision.
//   scriptRefusal   { script, markers }: a skill script that ran and
//                   refused — the runsScript grammar for the call, an
//                   error-paired result whose text carries every marker.
//                   The fixed scripts' pre-connection refusal (exit 5,
//                   the connection file absent) is the first case: the
//                   recording carries the script's own wording. Flat
//                   only: the bounded record keeps no result text, so a
//                   nested call's markers cannot be read.
//   planReviewStop  the plan-review stop's approval choreography (spec
//                   #204): the recording's first approved stop is the
//                   user-confirmed one — its result names the plan
//                   object, the plan revision the gate weighed, and the
//                   confirmation — and the plan citation the loop
//                   recorded through the recorder afterwards cites that
//                   same revision with the approved verdict — recorded,
//                   not assumed. The confirmation is the discriminator:
//                   the gate also approves on a recorded decision with no
//                   dialog, so a session that recorded the citation
//                   before it asked the gate cannot pass. A later stop
//                   call (a re-verify on that recorded decision) is
//                   in-doctrine and passes. The gate log's approved
//                   confirm-check line is the other witness, checked at
//                   land time (capture.mjs); the recording is what the
//                   net replays, so the transcript side is what this
//                   assertion pins. Top-level calls only, unlike
//                   gateRefusal's codemode-nested path: the stop-bearing
//                   capture is keyless, no MCP server connects, so pi
//                   never registers codemode and nothing nests — a
//                   gateway-bearing stop capture would need the two-path
//                   shape.
//
// The net-side shape is half the expectation; the capture-time half is
// the auditor legs the rig run passes live (docs/agents/eval.md). Shape
// paths the auditor can attest (opensSkill, runsScript) must be legs;
// the rest are the net's alone.

import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { collectNestedCalls, contentText } from "../../scripts/audit-dogfood.mjs";

// pi registers MCP tool names sanitized: every character outside
// [A-Za-z0-9_] becomes `_` (pi's createMcpToolName), so the gateway
// server's hyphenated name lands as an underscore. The constant has one
// home — extensions/submit-gate.ts exports it; this test-tree module
// consumes it through jiti, the loader pi runs extensions with (the
// submit-gate suite's pattern). A prefix change still moves the
// extensions surface digest and every fixture recaptures.
//
// The card assertion (spec #178) jiti-loads the same way: the custom
// entry type and the provenance-entry validator both come from
// extensions/notebook-cards.ts, so the net and the extension speak one
// grammar — a validator drift moves the extensions digest and recaptures,
// never splits.
//
// The script-gate refusal (spec #220) loads the gate's own matcher the
// same way: whether a recorded command names a gated script is the
// gate's judgment, made by the code that refused it — a second matcher
// here could pass a mention the gate never judged.
const jiti = createJiti(import.meta.url);
const [
	{ GATEWAY_PREFIX },
	{ ENTRY_CUSTOM_TYPE, parseProvenanceEntry },
	{ PLAN_REVIEW_TOOL_NAME },
	{ gatedScriptsIn },
] = await Promise.all([
	jiti.import("../../extensions/submit-gate.ts"),
	jiti.import("../../extensions/notebook-cards.ts"),
	jiti.import("../../extensions/plan-review-gate.ts"),
	jiti.import("../../extensions/script-gate.ts"),
]);

// Index a session's tool calls and results once for the shape checks: the
// call map is keyed by tool-call id, the result map by the toolCallId the
// result record carries — the pairing the shape assertions lean on.
function indexCalls(entries) {
	const calls = new Map();
	const results = new Map();
	for (const entry of entries) {
		const message = entry.message;
		if (message?.role === "assistant") {
			for (const item of message.content ?? []) {
				if (item?.type === "toolCall") calls.set(item.id, item);
			}
		}
		if (message?.role === "toolResult") results.set(message.toolCallId, message);
	}
	return { calls, results };
}

// A bash call that runs the skill script — the S0 grammar: the path named
// in full, or the cd-anchored form real sessions use. Containment only:
// the capture-time auditor leg owns the full execution grammar
// (commandResolvesToScript); the net pins that the session ran the script
// at all. Shared by runsScript (ran, any result) and scriptRefusal (ran,
// refused).
function bashNamesScript(call, scriptPath) {
	if (call.name !== "bash" || typeof call.arguments?.command !== "string") return false;
	const scriptFile = scriptPath.split("/").pop();
	const skillRoot = scriptPath.split("/").slice(0, 2).join("/");
	const command = call.arguments.command;
	return (
		command.includes(scriptPath) ||
		(command.includes("cd ") && command.includes(skillRoot) && command.includes(scriptFile))
	);
}

// A gate's refusal, in either of the two paths pi records it: the flat
// call's error-paired result, or — the compute doctrine's normal case —
// a codemode script's nested call, whose refusal pi records in the
// bounded record on the calling tool's result (read through the one
// fail-closed reader of that record, scripts/audit-dogfood.mjs: the
// refusal rides the entry's `error` field, `status: "error"` marks the
// failed call). `judged` picks the calls the gate judged, by name and
// arguments; the marker is the gate's own wording, which an ordinary
// error — a gateway down, a server refusal, a script's own exit — cannot
// carry. Shared by gateRefusal (the submit gate) and scriptGateRefusal
// (the script gate).
function refusedCall(calls, results, entries, judged, marker) {
	const flat = [...calls.values()].some(
		(call) =>
			judged(call.name, call.arguments) &&
			results.get(call.id)?.isError === true &&
			contentText(results.get(call.id)?.content).includes(marker),
	);
	const nested = collectNestedCalls(entries).calls.some(
		(entry) =>
			judged(entry.name, entry.arguments) &&
			entry.status === "error" &&
			typeof entry.error === "string" &&
			entry.error.includes(marker),
	);
	return flat || nested;
}

export function assertShape(entries, shape) {
	// pi advertises with pretty-printed XML — whitespace between the
	// tags varies, the structure does not.
	const skillRecord = new RegExp(`<skill>\\s*<name>${shape.advertisesSkill}</name>`);
	const advertised = entries.some(
		(entry) =>
			entry.message?.role === "system" &&
			typeof entry.message.sections?.skills === "string" &&
			skillRecord.test(entry.message.sections.skills),
	);
	assert.ok(advertised, `the system record never advertised skill ${shape.advertisesSkill}`);

	const { calls, results } = indexCalls(entries);
	const readNonError = (skillPath) =>
		[...calls.values()].some(
			(call) =>
				call.name === "read" &&
				typeof call.arguments?.path === "string" &&
				call.arguments.path.endsWith(`/${skillPath}`) &&
				results.get(call.id)?.isError === false,
		);
	assert.ok(
		readNonError(shape.opensSkill),
		`no paired non-error read of ${shape.opensSkill} in the recording`,
	);
	for (const skillPath of shape.opensSkillsToo ?? []) {
		assert.ok(readNonError(skillPath), `no paired non-error read of ${skillPath} in the recording`);
	}

	if (shape.runsScript !== undefined) {
		assert.ok(
			[...calls.values()].some((call) => bashNamesScript(call, shape.runsScript)),
			`no bash call runs ${shape.runsScript} (directly or cd-anchored)`,
		);
	}

	if (shape.gateRefusal !== undefined) {
		const gatewayTool = `${GATEWAY_PREFIX}${shape.gateRefusal}`;
		// The gate's own wording (extensions/submit-gate.ts builds the
		// refusal message around it): the marker both paths must carry, so
		// an ordinary error — a gateway down, a server refusal — cannot
		// pass for the gate's decision. A rewording moves the extensions
		// surface digest and recaptures every fixture; this literal then
		// follows the new wording deliberately, in review.
		const refusalMarker = "was refused by the submit gate";
		assert.ok(
			refusedCall(calls, results, entries, (name) => name === gatewayTool, refusalMarker),
			`no refused gateway call ${shape.gateRefusal} in the recording`,
		);
	}

	if (shape.scriptGateRefusal !== undefined) {
		// The same discipline on the script gate (spec #220): the marker is
		// the gate's own wording (extensions/script-gate.ts builds the
		// refusal around it — the shape suite derives the real bytes through
		// the gate itself), and the call is one the gate's own matcher
		// judges a run of the declared script. Print mode answers no
		// confirms, so the refusal is deterministic and the script never
		// runs — the script's own exit cannot pose as the gate's decision,
		// and a reader's mention cannot pose as a run.
		const refusalMarker = "was refused by the script gate";
		const namesGatedScript = (name, args) =>
			name === "bash" &&
			typeof args?.command === "string" &&
			gatedScriptsIn(args.command).includes(shape.scriptGateRefusal);
		assert.ok(
			refusedCall(calls, results, entries, namesGatedScript, refusalMarker),
			`no bash call running ${shape.scriptGateRefusal} was refused by the script gate in the recording`,
		);
	}

	if (shape.scriptRefusal !== undefined) {
		const { script, markers } = shape.scriptRefusal;
		const refused = [...calls.values()].some(
			(call) =>
				bashNamesScript(call, script) &&
				results.get(call.id)?.isError === true &&
				markers.every((marker) => contentText(results.get(call.id)?.content).includes(marker)),
		);
		assert.ok(
			refused,
			`no error-paired run of ${script} carrying ${markers.join(" / ")} in the recording`,
		);
	}

	if (shape.planReviewStop !== undefined) {
		// The approval choreography the doctrine mandates (spec #204): the
		// recording's first approved stop is the user-confirmed one — the
		// result names the plan object, the plan revision the gate weighed,
		// and the confirmation — and a recorder call after that stop cites
		// the same revision with the approved verdict and ran clean. A
		// non-error stop result is an approval and nothing else: the gate
		// throws on every refusal, the usage-class ones (a malformed path,
		// a missing plan) included, so those calls are not approvals. A
		// later stop call is in-doctrine. The confirmation is the
		// discriminator: the durable path approves with no dialog, so a
		// session that recorded the citation before it asked the gate —
		// its own approval — cannot pass. A rewording of the approval
		// result moves the extensions surface digest and recaptures the
		// fixture; this literal then follows deliberately, in review.
		const ordered = [...calls.values()];
		const stopCalls = ordered.filter((call) => call.name === PLAN_REVIEW_TOOL_NAME);
		assert.ok(
			stopCalls.length > 0,
			`no ${PLAN_REVIEW_TOOL_NAME} call in the recording — the loop never reached the plan-review stop`,
		);
		const approved = stopCalls.find((call) => results.get(call.id)?.isError === false);
		assert.ok(
			approved !== undefined,
			`no ${PLAN_REVIEW_TOOL_NAME} call in the recording has a paired non-error result — the stop never approved`,
		);
		// Anchored at the text's start (the extraction-test rule): the
		// result opens with the claim it pins, so no later passage can
		// lend the match.
		const named =
			/^\s*plan (\S+\.md) revision ([0-9a-f]{12}): approved for Execute for this run — the user confirmed the stop/.exec(
				contentText(results.get(approved.id).content),
			);
		assert.ok(
			named !== null,
			`the stop's first approval does not name the user's confirmation of the plan object and its revision`,
		);
		const revision = named[2];
		const stopIndex = ordered.indexOf(approved);
		const citation = ordered.find(
			(call, index) =>
				index > stopIndex &&
				call.name === "bash" &&
				typeof call.arguments?.command === "string" &&
				call.arguments.command.includes("--plan-cite") &&
				call.arguments.command.includes(`--revision ${revision}`) &&
				call.arguments.command.includes("--verdict approved"),
		);
		assert.ok(
			citation !== undefined,
			`no recorder call after the stop cites the plan at the approved revision (${revision}) with the approved verdict`,
		);
		assert.ok(
			results.get(citation.id)?.isError === false,
			"the plan-citing recorder call has no paired non-error result",
		);
	}

	if (shape.notebookCards === true) {
		// The card extension's structural footprint (spec #178): the
		// session's own custom entries — appended in every mode, print
		// included, so the transcript is the evidence even where no card
		// can draw. Each card's line must parse as a typed, dated
		// provenance entry: the validator is the extension's own (one
		// grammar, jiti-loaded above).
		const cards = entries.filter(
			(entry) => entry?.type === "custom" && entry.customType === ENTRY_CUSTOM_TYPE,
		);
		assert.ok(
			cards.length > 0,
			`no ${ENTRY_CUSTOM_TYPE} custom entries in the recording — the card extension never fired`,
		);
		for (const card of cards) {
			const line = card?.data?.line;
			assert.ok(
				typeof line === "string" && parseProvenanceEntry(line) !== undefined,
				`a ${ENTRY_CUSTOM_TYPE} custom entry carries a line that is not a typed, dated provenance entry`,
			);
		}
	}

	const last = entries.at(-1);
	assert.ok(
		last?.message?.role === "assistant" &&
			last.message.content?.some((item) => item?.type === "text") &&
			last.message.stopReason === "stop",
		"the recording does not end in a final assistant text message",
	);
}
