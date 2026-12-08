// Pins the rig invocation a scenario drives (spec #134): the prompt comes
// from the checked-in list and the legs ride in order.

import assert from "node:assert/strict";
import { test } from "node:test";
import { rigArgs, scenarioById } from "./capture.mjs";
import { SCENARIOS } from "./scenarios.mjs";
import { ROUTED_ID, ROUTED_PROVIDER, RIG_MODEL_REFERENCE } from "../rig/run.mjs";

// The --leg pairs the invocation carries, in list order.
function legsOf(args) {
	const legs = [];
	for (let i = 0; i < args.length; i++) {
		if (args[i] === "--leg") legs.push(args[++i]);
	}
	return legs;
}

test("the rig invocation runs the scenario's prompt with a bound, dir, and legs", () => {
	const connector = scenarioById("connector");
	const args = rigArgs(connector, "/tmp/ev");
	// rigArgs names the rig runner through the host's path module, so the
	// separator shape follows the platform; the intent — that the path is
	// the rig runner — is separator-neutral.
	assert.match(args[0].replaceAll("\\", "/"), /test\/rig\/run\.mjs$/);
	assert.equal(args[1], "run");
	assert.equal(args[2], connector.prompt);
	assert.equal(args.indexOf("--timeout"), 3);
	assert.equal(args[args.indexOf("--timeout") + 1], "600");
	assert.equal(args.indexOf("--session-dir"), 5);
	assert.equal(args[args.indexOf("--session-dir") + 1], "/tmp/ev");
	assert.deepEqual(legsOf(args), connector.legs);
});

// The per-scenario bound (2026-12-06, the S4/S5 recapture rounds): an entry
// may declare timeoutSeconds, and the declaration rides the invocation in
// place of the 600s default. The orchestrator's whole-loop turn declares
// 1500s after three S4 rolls outlived 600s mid-turn.
test("a scenario's declared bound rides the rig invocation", () => {
	const orchestrator = scenarioById("orchestrator");
	const args = rigArgs(orchestrator, "/tmp/ev");
	assert.equal(orchestrator.timeoutSeconds, 1500);
	assert.equal(args[args.indexOf("--timeout") + 1], "1500");
	for (const scenario of SCENARIOS) {
		if (scenario.timeoutSeconds === undefined) {
			const args = rigArgs(scenario, "/tmp/ev");
			assert.equal(
				args[args.indexOf("--timeout") + 1],
				"600",
				`${scenario.id}: the default bound moved`,
			);
		}
	}
});

test("no rig invocation carries a --gateway flag, and every leg rides in order", () => {
	for (const scenario of SCENARIOS) {
		const args = rigArgs(scenario, "/tmp/ev");
		assert.equal(
			args.includes("--gateway"),
			false,
			`${scenario.id}: the gateway flag left the rig at spec #222`,
		);
		assert.deepEqual(legsOf(args), scenario.legs, `${scenario.id}: leg order drifted`);
	}
});

// The pool pass-through (spec #167): --pool <pack> rides exactly when the
// scenario declares a pack — the staged state is what makes the capture's
// session load the pack, so a dropped flag would silently capture an
// empty-pool session and the auditor leg would refuse it.
test("exactly the pool scenarios pass --pool with their declared pack", () => {
	for (const scenario of SCENARIOS) {
		const args = rigArgs(scenario, "/tmp/ev");
		const at = args.indexOf("--pool");
		if (scenario.pool === undefined) {
			assert.equal(at, -1, `${scenario.id}: --pool must not ride unless the scenario declares it`);
		} else {
			assert.notEqual(at, -1, `${scenario.id}: --pool must ride when the scenario declares it`);
			assert.equal(args[at + 1], scenario.pool);
		}
	}
});

// The rpc pass-through (spec #204): --rpc rides exactly when the scenario
// declares it — the stop-bearing capture's session runs through the
// confirm driver, and a print-mode stop capture would pin a refusal where
// the doctrine's approval choreography belongs.
test("exactly the rpc scenarios pass --rpc", () => {
	for (const scenario of SCENARIOS) {
		const args = rigArgs(scenario, "/tmp/ev");
		assert.equal(
			args.filter((arg) => arg === "--rpc").length,
			scenario.rpc === true ? 1 : 0,
			`${scenario.id}: --rpc must ride exactly when the scenario declares it`,
		);
	}
});

// The routing pass-through (spec #212): --routing rides exactly when the
// scenario declares it, and a routed shape's literals are the rig's own
// staged constants — one home for each literal, pinned across the two
// surfaces, so the net's pool can never drift from the staged file.
test("exactly the routing scenarios pass --routing with the rig's staged constants", () => {
	for (const scenario of SCENARIOS) {
		const args = rigArgs(scenario, "/tmp/ev");
		assert.equal(
			args.filter((arg) => arg === "--routing").length,
			scenario.routing === true ? 1 : 0,
			`${scenario.id}: --routing must ride exactly when the scenario declares it`,
		);
		const routed = scenario.shape?.routed;
		if (routed === undefined) {
			assert.equal(
				scenario.routing,
				undefined,
				`${scenario.id}: the routing flag needs a routed shape — a virtual selection with no declared footprint pins nothing`,
			);
			continue;
		}
		assert.equal(scenario.routing, true, `${scenario.id}: a routed shape needs the routing flag`);
		assert.equal(routed.virtual, `${ROUTED_PROVIDER} ${ROUTED_ID}`, `${scenario.id}: the routed shape's virtual selection is not the rig's`);
		assert.deepEqual(routed.pool, [RIG_MODEL_REFERENCE], `${scenario.id}: the routed shape's pool is not the rig's staged reference`);
	}
});
