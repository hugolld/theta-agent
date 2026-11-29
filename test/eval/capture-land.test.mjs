// Pins the land-time witness for the plan-review stop (spec #204): a
// stop-bearing capture lands only when its gate log shows the stop decided
// through its dialog. The check field is the discriminator — the gate also
// approves on durable-approval with no dialog, so an approved line alone
// would let a session that recorded its own approval land as the doctrine's
// approval choreography.

import assert from "node:assert/strict";
import { test } from "node:test";
import { stopWitnessFailure } from "./capture.mjs";

const STOP = "theta_plan_review";
const line = (check, decision, tool = STOP) =>
	JSON.stringify({ check, decision, tool, toolCallId: "c1", ts: "2026-11-29T00:00:00.000Z" });
const log = (...lines) => `${lines.join("\n")}\n`;

test("the witness passes on the stop approved through its confirm", () => {
	assert.equal(stopWitnessFailure(log(line("confirm", "approved"))), undefined);
});

test("the witness reads only the stop tool's lines", () => {
	// A gateway-bearing capture's log carries the submit gate's lines too;
	// a refused submit there is that gate's record, not the stop's.
	assert.equal(
		stopWitnessFailure(log(line("confirm", "refused", "mcp__theta_compute__submit_job"), line("confirm", "approved"))),
		undefined,
	);
});

test("the witness passes on a later stop call that re-verified on the durable approval", () => {
	assert.equal(
		stopWitnessFailure(log(line("confirm", "approved"), line("durable-approval", "approved"))),
		undefined,
	);
});

test("the witness reds on a durable approval alone — the session's own recorded approval", () => {
	assert.match(
		stopWitnessFailure(log(line("durable-approval", "approved"))),
		/does not carry the stop's approval through its dialog/,
	);
});

test("the witness reds on a refused stop, even beside a later approval", () => {
	assert.match(
		stopWitnessFailure(log(line("confirm", "refused"), line("confirm", "approved"))),
		/does not carry the stop's approval through its dialog/,
	);
});

test("the witness reds on a drift line for the stop", () => {
	assert.match(
		stopWitnessFailure(log(line("confirm", "approved"), line("stack", "drift"))),
		/does not carry the stop's approval through its dialog/,
	);
});

test("the witness reds when no stop was decided", () => {
	assert.match(stopWitnessFailure(""), /does not carry the stop's approval through its dialog/);
	assert.match(stopWitnessFailure(log(line("confirm", "refused", "mcp__theta_compute__submit_job"))), /does not carry/);
});

test("the witness reds on a log that is not valid JSONL", () => {
	assert.match(stopWitnessFailure('{"check":"confirm"\n'), /is not valid JSONL — redo the capture/);
});
