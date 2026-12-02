// One home for the gate suites' shared test scaffolding: the stub handler
// context, the stacked-confirms fixture and its out-of-order resolution,
// and the gate-log reader the default-sink tests share.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { GATE_LOG_NAME } = await jiti.import("../../extensions/lib/gate-framework.ts");

export function stubGateContext({ answer = false, cwd, sessionManager } = {}) {
	const calls = [];
	return {
		calls,
		...(cwd !== undefined ? { cwd } : {}),
		ui: {
			confirm: async (...args) => {
				calls.push(args);
				return answer;
			},
		},
		...(sessionManager !== undefined ? { sessionManager } : {}),
	};
}

/**
 * The stacked-confirms fixture: a gate wired to an in-memory log sink,
 * and a confirm context whose dialogs never answer themselves — every
 * resolution rides the pending list, so the test orders the settlements
 * itself.
 */
export function stackedConfirmsFixture(makeGate) {
	const lines = [];
	const gate = makeGate((line) => lines.push(line));
	const pending = [];
	const ctx = {
		ui: {
			confirm: (_title, message) =>
				new Promise((resolve) => {
					pending.push({ message, resolve });
				}),
		},
	};
	return { lines, gate, ctx, pending };
}

/**
 * Two stacked confirms resolved out of order — the second call's dialog
 * settles first while the first's stays pending, the case pi 1.4.0's
 * concurrent-dialog fix made sound. Approves the second call and awaits
 * its gate promise to settlement, then refuses the first; the caller
 * pins the two results.
 */
export async function resolveStackedConfirms(pending, second, first) {
	pending[1].resolve(true);
	const secondResult = await second;
	pending[0].resolve(false);
	const firstResult = await first;
	return { firstResult, secondResult };
}

export function readGateLogLines(sessionDir) {
	return fs
		.readFileSync(path.join(sessionDir, GATE_LOG_NAME), "utf8")
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line));
}

/**
 * The completion-order pin: the [toolCallId, decision] pairs read back in
 * the order the dialogs settled.
 */
export function assertCompletionOrder(lines, expected) {
	assert.deepEqual(
		lines.map((line) => [line.toolCallId, line.decision]),
		expected,
	);
}
