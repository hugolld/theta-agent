import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { createJiti } from "jiti";
import { escapeRegExp } from "./helpers/escape-regexp.mjs";
import { assertCompletionOrder, readGateLogLines, resolveStackedConfirms, stackedConfirmsFixture, stubGateContext } from "./helpers/gate-stubs.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// The script gate (spec #220, ADR 0010): the gate framework's third
// instance, confirming the HEBMU-first compute path's `submit` and
// `cancel` fixed scripts before a bash command runs them. The test drives
// the extension's real handler — loaded through jiti, the loader pi runs
// extensions with — with a stub confirm on the handler context and an
// injectable gate-log sink, exactly as the submit gate's suite does. The
// matcher is a pure function over the command text, so it gets its own
// table of pins: the runs that flag under every interpreter and path form,
// the mentions that pass, the near-misses the name regex refuses, and the
// recall-first bias pinned honestly where it over-flags.
const jiti = createJiti(import.meta.url);
const {
	SCRIPT_CONFIRM_SET,
	createScriptGate,
	gatedScriptsIn,
	default: registerScriptGate,
} = await jiti.import("../extensions/script-gate.ts");

// The stub context is the shared helper's (test/helpers/gate-stubs.mjs):
// the confirm records its arguments and answers the scripted boolean; the
// sessionManager stays absent unless a test supplies one.
const stubContext = (answer, sessionManager) =>
	stubGateContext({ answer, sessionManager });

const makeEvent = (command, parentToolCallId) => ({
	type: "tool_call",
	toolCallId: "t1",
	...(parentToolCallId !== undefined ? { parentToolCallId } : {}),
	toolName: "bash",
	input: { command },
});

const makeGate = (log) => createScriptGate(log && { log });

// The dialog's spend lines, one per confirm-set name — the bytes the user
// answers on. The refusal wording below is pinned as whole literal strings
// instead (the eval shape assertions bind the extension-strings surface
// class), never assembled by a helper that mirrors the gate's own logic.
const SPEND = {
	"submit.py": "This spends cluster time: the job enters the Slurm queue.",
	"cancel.py": "This stops cluster work: the job is cancelled.",
};

// The log line's fixed shape, checked field by field (the approved line
// carries `parentToolCallId` and `reason` as undefined-valued keys, which
// a whole-object deepEqual would have to spell out for every test).
const assertLogLine = (line, decision, toolCallId, parentToolCallId) => {
	assert.equal(line.check, "confirm", "the one check decides every gated command");
	assert.equal(line.decision, decision);
	assert.equal(line.tool, "bash", "the log names the tool call the gate judged");
	assert.equal(line.toolCallId, toolCallId);
	assert.equal(line.parentToolCallId, parentToolCallId);
	assert.equal(typeof line.ts, "string");
	assert.match(line.ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
};

// ---------------------------------------------------------------------------
// The matcher (recall-first): every pin is a whole command string.

test("the confirm set is the literal two-script set", () => {
	assert.deepEqual([...SCRIPT_CONFIRM_SET].sort(), ["cancel.py", "submit.py"]);
	// The read-only fixed scripts stay out: no confirm, ever.
	for (const ungated of ["stage.py", "status.py", "fetch.py"]) {
		assert.equal(SCRIPT_CONFIRM_SET.has(ungated), false, `${ungated} must stay ungated`);
	}
	// every set name is one the matcher finds, and the name regex derives
	// from the set — a name added to the set is gated without a second edit
	for (const name of SCRIPT_CONFIRM_SET) {
		assert.deepEqual(gatedScriptsIn(`python3 x/${name}`), [name]);
	}
});

test("a run of either gated script flags, under any interpreter or path form", () => {
	const flagged = [
		// the plain invocation
		["python3 scripts/submit.py --run af3", ["submit.py"]],
		["python3 skills/hebmu-cluster-slurm/scripts/cancel.py 42", ["cancel.py"]],
		// direct execution by path — the shebang
		["./scripts/submit.py", ["submit.py"]],
		["~/theta/skills/hebmu-cluster-slurm/scripts/submit.py --dry-run", ["submit.py"]],
		// a path in double quotes, relative and absolute, run and direct
		['python3 "/opt/scripts/submit.py"', ["submit.py"]],
		['"/opt/scripts/cancel.py" --job 42', ["cancel.py"]],
		["python3 '/opt/scripts/submit.py'", ["submit.py"]],
		// the interpreters and sources, covered by omission from the readers
		["sh scripts/submit.py", ["submit.py"]],
		["bash -x scripts/submit.py", ["submit.py"]],
		["source scripts/submit.py", ["submit.py"]],
		[". ./scripts/cancel.py", ["cancel.py"]],
		["xargs -I{} python3 scripts/submit.py {}", ["submit.py"]],
		// a non-reader before it
		["cd scripts && python3 submit.py", ["submit.py"]],
		["ssh cluster 'python3 ~/theta/scripts/submit.py'", ["submit.py"]],
		["ssh cluster \"cat scripts/submit.py\"", ["submit.py"]],
	];
	for (const [command, expected] of flagged) {
		assert.deepEqual(gatedScriptsIn(command), expected, command);
	}
});

test("a mention from a pure reader passes — a mention, never a run", () => {
	for (const command of [
		"cat scripts/submit.py",
		"head -20 scripts/submit.py | tail -5",
		'rg -n "sbatch" scripts/submit.py',
		"grep -c sbatch scripts/cancel.py",
		"ls -la scripts/submit.py scripts/cancel.py",
		'echo "submit.py"',
		"echo submit.py cancel.py",
		"wc -l scripts/cancel.py",
		"sed -n '1,40p' scripts/submit.py",
		"awk 'NR <= 10' scripts/submit.py",
		"jq .scripts scripts/submit.py",
		"stat -f '%z' scripts/cancel.py",
		"shasum -a 256 scripts/submit.py",
		"diff scripts/submit.py scripts/submit.py.orig",
		"column -t < scripts/submit.py",
		"test -f scripts/submit.py && echo present",
		"[ -f scripts/submit.py ] && echo present",
		"which submit.py",
		"type cancel.py",
	]) {
		assert.deepEqual(gatedScriptsIn(command), [], command);
	}
});

test("the stage, status, and fetch scripts never match", () => {
	for (const command of [
		"python3 scripts/stage.py --src data/",
		"python3 scripts/status.py --job 42",
		"python3 scripts/fetch.py --job 42 --dest out/",
		"./scripts/stage.py",
		"ssh cluster 'python3 ~/theta/scripts/status.py'",
	]) {
		assert.deepEqual(gatedScriptsIn(command), [], command);
	}
});

test("a pipeline or a list flags when any segment runs the script", () => {
	const flagged = [
		["cat notes.md | python3 scripts/submit.py", ["submit.py"]],
		["python3 scripts/submit.py | tee submit.log", ["submit.py"]],
		["ls && python3 scripts/cancel.py 42", ["cancel.py"]],
		["python3 scripts/submit.py &", ["submit.py"]],
		["(cd scripts && python3 submit.py)", ["submit.py"]],
		["{ python3 submit.py; }", ["submit.py"]],
		["python3 scripts/submit.py\nsqueue -u me", ["submit.py"]],
		["true || python3 scripts/cancel.py 42", ["cancel.py"]],
	];
	for (const [command, expected] of flagged) {
		assert.deepEqual(gatedScriptsIn(command), expected, command);
	}
});

test("the wrapper heads do not hide a run", () => {
	for (const command of [
		"timeout 300 python3 scripts/submit.py",
		"env VAR=1 python3 scripts/submit.py",
		"env VAR=1 THETA_X=y ./scripts/submit.py",
		"nohup python3 scripts/submit.py &",
		"exec ./scripts/submit.py",
		"command python3 scripts/submit.py",
		"builtin command python3 scripts/submit.py",
		"time python3 scripts/submit.py",
		"nice -n 5 python3 scripts/submit.py",
		"caffeinate -i python3 scripts/submit.py",
		"VAR=1 python3 scripts/submit.py",
		"python3 scripts/submit.py > run.log 2>&1",
		"< jobs.txt python3 scripts/submit.py",
	]) {
		assert.deepEqual(gatedScriptsIn(command), ["submit.py"], command);
	}
	// and a wrapper around a reader stays a mention
	assert.deepEqual(gatedScriptsIn("env VAR=1 cat scripts/submit.py"), []);
});

test("a near-miss name does not match", () => {
	for (const command of [
		"python3 scripts/submit.pyc",
		"python3 scripts/submit.py.bak",
		"python3 scripts/submit.py.orig",
		"python3 resubmit.py",
		"python3 my-submit.py",
		"python3 scripts/cancel.python",
		"python3 scripts/uncancel.py",
		"python3 scripts/pre_cancel.py",
		"echo submit_py",
	]) {
		assert.deepEqual(gatedScriptsIn(command), [], command);
	}
});

test("both gated names in one command report both, sorted", () => {
	for (const command of [
		"python3 scripts/submit.py; sleep 5; python3 scripts/cancel.py 42",
		"python3 scripts/cancel.py 42 && python3 scripts/submit.py",
	]) {
		assert.deepEqual(gatedScriptsIn(command), ["cancel.py", "submit.py"], command);
	}
	// a mention of one beside a run of the other reports both found names
	assert.deepEqual(gatedScriptsIn("cat scripts/cancel.py | python3 scripts/submit.py"), [
		"cancel.py",
		"submit.py",
	]);
});

test("a backtick- or $()-embedded execution flags", () => {
	assert.deepEqual(gatedScriptsIn('echo "started `python3 scripts/submit.py`"'), ["submit.py"]);
	assert.deepEqual(gatedScriptsIn("echo started $(python3 scripts/submit.py)"), ["submit.py"]);
});

test("the recall-first bias: a non-reader head flags even when the script is only mentioned", () => {
	// The header's recorded false positives, pinned so a later narrowing is
	// a conscious delta with its own pin rather than a silent one.
	for (const command of [
		"cd scripts && cat submit.py", // cd is not a reader
		"timeout 5 cat submit.py", // the wrapper's argument becomes the head
		'echo "see submit.py (v2)"', // the splitter is not quote-aware: ( and ) split
		"# python3 submit.py", // a comment line is a segment like any other
		"find . -name submit.py", // find stays out of the readers: -exec runs
	]) {
		assert.deepEqual(gatedScriptsIn(command), ["submit.py"], command);
	}
});

// ---------------------------------------------------------------------------
// The handler: the dialog, the refusal, the gate log, the ungated calls.

test("a gated bash command is confirmed, and approval passes it through with an approved log line", async () => {
	const lines = [];
	const gate = makeGate((l) => lines.push(l));
	const ctx = stubContext(true);
	const result = await gate(makeEvent("python3 scripts/submit.py --run af3"), ctx);
	assert.equal(result, undefined, "an approved command passes through");
	assert.equal(ctx.calls.length, 1, "exactly one dialog");
	const [title, message] = ctx.calls[0];
	assert.equal(title, "theta script gate");
	// the message names the script, spends one line on it, and carries the
	// whole command — the user judges the command, not a summary
	const [header, spend, command] = message.split("\n");
	assert.match(header, /^Allow the command\? It runs the fixed script submit\.py\.$/);
	assert.equal(spend, `submit.py: ${SPEND["submit.py"]}`);
	assert.equal(command, "python3 scripts/submit.py --run af3");
	assert.equal(lines.length, 1);
	assertLogLine(lines[0], "approved", "t1", undefined);
	assert.equal(lines[0].reason, undefined, "an approval settles without a reason");
});

test("a refused command is blocked with the pinned refusal and logs the refused line", async () => {
	const lines = [];
	const gate = makeGate((l) => lines.push(l));
	const ctx = stubContext(false);
	const result = await gate(makeEvent("python3 scripts/cancel.py 42"), ctx);
	assert.deepEqual(Object.keys(result ?? {}).sort(), ["block", "reason"]);
	assert.equal(result.block, true);
	assert.equal(
		result.reason,
		"cancel.py was refused by the script gate — ask the user to approve it in the confirm dialog, never retry it unprompted",
	);
	assert.equal(ctx.calls.length, 1, "a refusal is the dialog's answer, not a skip");
	assert.equal(lines.length, 1);
	assertLogLine(lines[0], "refused", "t1", undefined);
	assert.equal(lines[0].reason, result.reason, "the log carries the refusal the model saw");
	// the submit script's own wording, pinned whole as well
	const refusedSubmit = await gate(makeEvent("python3 scripts/submit.py"), stubContext(false));
	assert.equal(
		refusedSubmit.reason,
		"submit.py was refused by the script gate — ask the user to approve it in the confirm dialog, never retry it unprompted",
	);
});

test("a command gating both scripts spends one line on each, and the refusal names both", async () => {
	const gate = makeGate();
	const ctx = stubContext(false);
	const result = await gate(makeEvent("python3 scripts/submit.py; python3 scripts/cancel.py 42"), ctx);
	const [header, ...rest] = ctx.calls[0][1].split("\n");
	assert.equal(header, "Allow the command? It runs the fixed scripts cancel.py, submit.py.");
	assert.ok(rest.includes(`cancel.py: ${SPEND["cancel.py"]}`), "one spend line for cancel.py");
	assert.ok(rest.includes(`submit.py: ${SPEND["submit.py"]}`), "one spend line for submit.py");
	assert.equal(
		result.reason,
		"cancel.py, submit.py was refused by the script gate — ask the user to approve it in the confirm dialog, never retry it unprompted",
	);
});

test("a nested call carries its parent into the dialog, the refusal, and the gate log", async () => {
	const lines = [];
	const gate = makeGate((l) => lines.push(l));
	const nestedEvent = makeEvent("python3 scripts/submit.py", "call_codemode_1");
	// pi assigns a nested call's own id as `<parent id>/<n>`
	nestedEvent.toolCallId = "call_codemode_1/2";

	const ctx = stubContext(false);
	const result = await gate(nestedEvent, ctx);
	assert.match(ctx.calls[0][1], /parent call call_codemode_1/);
	assert.equal(
		result.reason,
		"submit.py (nested under tool call call_codemode_1) was refused by the script gate — ask the user to approve it in the confirm dialog, never retry it unprompted",
	);
	assert.equal(lines.length, 1);
	assertLogLine(lines[0], "refused", "call_codemode_1/2", "call_codemode_1");

	// the approved path logs the parent the same way
	const approved = await gate(nestedEvent, stubContext(true));
	assert.equal(approved, undefined);
	assert.equal(lines.length, 2);
	assertLogLine(lines[1], "approved", "call_codemode_1/2", "call_codemode_1");
	// a direct call logs no parent, and its dialog carries no nested note
	const direct = stubContext(true);
	await gate(makeEvent("python3 scripts/submit.py"), direct);
	assert.doesNotMatch(direct.calls[0][1], /parent call/);
	assert.equal(lines.length, 3);
	assertLogLine(lines[2], "approved", "t1", undefined);
});

test("ungated bash commands pass without a dialog or a log line", async () => {
	const lines = [];
	const gate = makeGate((l) => lines.push(l));
	for (const command of [
		"python3 scripts/stage.py --src data/",
		"python3 scripts/status.py --job 42",
		"cat scripts/submit.py",
		'echo "submit.py"',
		"ls -la",
		"",
	]) {
		const ctx = stubContext(false);
		const result = await gate(makeEvent(command), ctx);
		assert.equal(result, undefined, `${JSON.stringify(command)} should pass through`);
		assert.deepEqual(ctx.calls, [], `${JSON.stringify(command)} must not prompt`);
	}
	assert.deepEqual(lines, [], "an ungated call logs nothing, by design");
});

test("every non-bash call passes through ungated", async () => {
	const lines = [];
	const gate = makeGate((l) => lines.push(l));
	for (const [toolName, input] of [
		["read", { path: "scripts/submit.py" }],
		["write", { path: "scripts/submit.py", content: "#!/usr/bin/env python3\n" }],
		["mcp__theta_compute__submit_job", { run_name: "af3" }],
		["theta_plan_review", { planPath: ".theta/plans/2026-12-02-af3.md" }],
		// the nested caller itself: the gate judges the bash call it issues
		["codemode", { script: 'tools.bash({ command: "python3 scripts/submit.py" })' }],
	]) {
		const ctx = stubContext(false);
		const result = await gate({ type: "tool_call", toolCallId: "t1", toolName, input }, ctx);
		assert.equal(result, undefined, `${toolName} is not the script gate's to judge`);
		assert.deepEqual(ctx.calls, [], `${toolName} must not prompt`);
	}
	assert.deepEqual(lines, []);
});

test("a bash event whose command is missing or not a string returns undefined silently", async () => {
	const lines = [];
	const gate = makeGate((l) => lines.push(l));
	for (const input of [
		{},
		{ command: undefined },
		{ command: 42 },
		{ command: null },
		{ command: ["python3", "scripts/submit.py"] },
		// never stringified into a match: a non-string command is the bash
		// tool's own schema failure, not a gated run
		{ command: { toString: () => "python3 scripts/submit.py" } },
	]) {
		const ctx = stubContext(false);
		const result = await gate({ type: "tool_call", toolCallId: "t1", toolName: "bash", input }, ctx);
		assert.equal(result, undefined, `${JSON.stringify(input)} must pass silently`);
		assert.deepEqual(ctx.calls, [], `${JSON.stringify(input)} must not prompt`);
	}
	assert.deepEqual(lines, []);
});

test("the default export registers the gate as the tool_call handler", async () => {
	const registered = [];
	const pi = {
		on: (event, handler) => {
			registered.push([event, handler]);
		},
	};
	registerScriptGate(pi);
	assert.deepEqual(registered.map(([event]) => event), ["tool_call"]);
	const [, handler] = registered[0];
	const ctx = stubContext(false);
	const result = await handler(makeEvent("python3 scripts/submit.py"), ctx);
	assert.equal(result.block, true);
});

test("stacked confirms resolve to their own calls under interleaving", async () => {
	// Two confirms whose resolutions the test orders: the fixture wires
	// the gate to an in-memory log sink and confirms that never answer,
	// the framework's checks-with-no-state discipline keeping them apart.
	const { lines, gate, ctx, pending } = stackedConfirmsFixture(makeGate);
	const event = (id, command) => ({ type: "tool_call", toolCallId: id, toolName: "bash", input: { command } });
	const a = gate(event("call_a", "python3 scripts/submit.py"), ctx);
	const b = gate(event("call_b", "python3 scripts/cancel.py 42"), ctx);
	await new Promise((resolve) => setImmediate(resolve)); // both dialogs open
	assert.equal(pending.length, 2);
	assert.match(pending[0].message, /submit\.py/);
	assert.doesNotMatch(pending[0].message, /cancel\.py/);
	assert.match(pending[1].message, /cancel\.py/);
	const { firstResult: refusal, secondResult: passThrough } = await resolveStackedConfirms(pending, b, a);
	assert.equal(passThrough, undefined);
	assert.equal(refusal.block, true);
	assert.match(refusal.reason, new RegExp(escapeRegExp("submit.py was refused by the script gate")));
	assertCompletionOrder(lines, [
		["call_b", "approved"],
		["call_a", "refused"],
	]);
});

test("the default log sink appends beside the session transcript, and a missing session logs nowhere", async (t) => {
	const sd = tempDir(t, "script-gate-log-");
	const sessionManager = { getSessionFile: () => path.join(sd, "session.jsonl") };
	const gate = createScriptGate();
	await gate(makeEvent("python3 scripts/submit.py"), stubContext(true, sessionManager));
	await gate(makeEvent("python3 scripts/cancel.py 42"), stubContext(false, sessionManager));
	// one intact JSONL line per decision, beside the transcript, in the
	// shared ledger the submit gate's suite pins the other side of
	const logged = readGateLogLines(sd);
	assert.deepEqual(
		logged.map((l) => [l.decision, l.tool, l.check]),
		[
			["approved", "bash", "confirm"],
			["refused", "bash", "confirm"],
		],
	);
	assert.match(logged[1].reason, /refused by the script gate/);
	// no session file and a throwing manager both leave the decision unchanged
	const noFile = stubContext(true, { getSessionFile: () => undefined });
	assert.equal(await gate(makeEvent("python3 scripts/submit.py"), noFile), undefined);
	const broken = stubContext(false, { getSessionFile: () => { throw new Error("gone"); } });
	assert.equal((await gate(makeEvent("python3 scripts/submit.py"), broken)).block, true);
	assert.equal(readGateLogLines(sd).length, 2);
});
