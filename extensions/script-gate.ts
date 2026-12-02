import type {
	ExtensionAPI,
	ToolCallEvent,
	ToolCallEventResult,
} from "@earendil-works/pi-coding-agent";
import {
	type GateCheck,
	type GateContext,
	type GateLogSink,
	runGateChecks,
	writeGateDecision,
} from "./lib/gate-framework.ts";

/**
 * The script gate (spec #220, ADR 0010) — the gate framework's third
 * instance, after the submit gate and the plan-review gate. It is the
 * permission extension that confirms the `submit` and `cancel` fixed
 * scripts of the HEBMU-first compute path before a bash command runs them.
 * On that path no gateway server holds a submit capability or writes an
 * audit line — a fixed script drives Slurm over the researcher's own SSH
 * identity — so this gate is the one stop between the model and the queue.
 * The stage, status, and fetch scripts run ungated, like the gateway's
 * read-only tools. One instance on the `tool_call` event for bash, it
 * matches the script file paths in the command text with the recall-first
 * matcher below, confirms with one dialog, and logs one `gate.jsonl` line
 * per gated decision beside the submit gate's — one ledger, every gate.
 *
 * The matcher, `gatedScriptsIn`, is not a shell parser; it is a text scan
 * with a pass-list, built never to miss a run:
 *
 * 1. Any path-like occurrence of a confirm-set name opens the match — the
 *    name regex's guards refuse a longer word (`resubmit.py`,
 *    `my-submit.py`) and a longer extension (`submit.pyc`,
 *    `submit.py.bak`). No occurrence, no gate.
 * 2. The command splits into simple-command segments on `&&`, `||`, `|`,
 *    `;`, `&`, `(`, `)`, `{`, `}`, a newline, and a backtick, so a
 *    pipeline member, a subshell, and a command substitution each get a
 *    head of their own.
 * 3. A segment's head is its first word that is neither a `VAR=value`
 *    assignment nor a redirection (`>`, `2>`, `<`) once the wrapper heads
 *    (`env`, `nohup`, `exec`, `timeout`, …) are skipped — taken as a
 *    basename with its quotes stripped.
 * 4. A gated name as a head, or any head outside the pure-reader set,
 *    flags the command: `python3 x/submit.py`, `./submit.py`,
 *    `sh submit.py`, `cd scripts && python3 submit.py`, and
 *    `ssh host 'python3 submit.py'` all flag with no interpreter list.
 *    Only a command whose every head is a reader (`cat submit.py`,
 *    `rg sbatch submit.py`, `echo "submit.py"`) passes — a mention, never
 *    a run.
 *
 * Recorded limits — an honest-usage boundary, like the submit gate's
 * (which binds only the calls that pass through pi's tool-call pipeline):
 * a session can copy, rename, or hand-write its own ssh command and the
 * gate cannot see it; the gate binds only the fixed scripts it ships, by
 * name. A reader's own escape hatch (`awk`'s `system()`) sits outside the
 * match the same way. The bias is deliberate and its false positives are
 * cheap: a quoted mention beside a shell metacharacter, a comment line, a
 * `cd` before a `cat`, or a wrapper's argument becoming the head
 * (`timeout 5 cat submit.py`) each cost one confirm; a miss would spend
 * cluster time.
 */

/**
 * The confirm set, declared once: each fixed script that spends or stops
 * cluster work (GLOSSARY's Script gate definition, made literal), with the
 * spend line the dialog shows beside its name. The stage, status, and
 * fetch scripts are read-only and never enter it. The exported set and
 * the name regex both derive from this table, so none of the three can
 * drift from the others.
 */
const CONFIRM_ENTRIES: ReadonlyMap<string, string> = new Map([
	["submit.py", "This spends cluster time: the job enters the Slurm queue."],
	["cancel.py", "This stops cluster work: the job is cancelled."],
]);

/** The confirm set by name — the gated names a bash command may run. */
export const SCRIPT_CONFIRM_SET: ReadonlySet<string> = new Set(CONFIRM_ENTRIES.keys());

/** Escape a literal for a regex alternation (the names carry a dot). */
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The name occurrence, path-like: not preceded by a word character, a dot,
 * or a dash (so `resubmit.py` and `my-submit.py` stay out) and not followed
 * by one (so `submit.pyc` and `submit.py.bak` stay out). The capture is
 * the full name, so the matcher's report needs no reassembly.
 */
const GATED_NAME_RE = new RegExp(
	`(?<![\\w.\\-])(${[...SCRIPT_CONFIRM_SET].map(escapeRegExp).join("|")})(?![\\w.\\-])`,
	"g",
);

/**
 * The simple-command split: the shell's list and pipeline operators (the
 * two-character ones first, so `&&` never splits as two `&`), the grouping
 * and subshell brackets, a newline, and the backtick. Not quote-aware —
 * the header's limits.
 */
const SEGMENT_SPLIT_RE = /&&|\|\||[|;&(){}\n`]/;

/**
 * The wrapper heads: a command's own head follows their names, so the
 * matcher skips them and keeps looking. Their arguments are not skipped —
 * `timeout 300 …` makes `300` the head, which flags like any non-reader:
 * the recall-first bias, one confirm over one ungated run.
 */
const SKIP_HEADS: ReadonlySet<string> = new Set([
	"env",
	"nohup",
	"exec",
	"command",
	"builtin",
	"time",
	"nice",
	"caffeinate",
	"timeout",
]);

/**
 * The pure readers — the only heads that make a gated name a mention: they
 * read or transform text and never run a script. Anything else flags, so
 * no interpreter list is needed and `sh`, `bash`, `source`, `ssh`, `xargs`
 * are covered by omission. (`find` stays out on purpose: `-exec` runs.)
 */
const READERS: ReadonlySet<string> = new Set([
	"cat",
	"head",
	"tail",
	"less",
	"more",
	"wc",
	"ls",
	"stat",
	"file",
	"shasum",
	"sha256sum",
	"md5",
	"md5sum",
	"diff",
	"cmp",
	"nl",
	"bat",
	"grep",
	"egrep",
	"fgrep",
	"rg",
	"awk",
	"sed",
	"jq",
	"yq",
	"sort",
	"uniq",
	"cut",
	"tr",
	"column",
	"echo",
	"printf",
	"true",
	"false",
	"test",
	"[",
	"[[",
	"which",
	"type",
]);

/** A `VAR=value` assignment prefix — skipped on the way to the head. */
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** A redirection word (`>`, `>>`, `2>`, `<`, `2>&1`) — skipped the same way. */
const REDIRECTION_RE = /^\d*[<>]/;

/**
 * A segment's head word: the first word that is neither an assignment nor
 * a redirection and not a wrapper head, as a basename with its quotes
 * stripped — or undefined for a segment that has none (empty, or only
 * assignments and redirections).
 */
function headOf(segment: string): string | undefined {
	for (const word of segment.trim().split(/\s+/)) {
		if (word === "" || ASSIGNMENT_RE.test(word) || REDIRECTION_RE.test(word)) continue;
		const base = word.slice(word.lastIndexOf("/") + 1).replace(/^["']+|["']+$/g, "");
		if (base === "" || SKIP_HEADS.has(base)) continue;
		return base;
	}
	return undefined;
}

/**
 * The matcher: the confirm-set names a bash command runs, sorted — or an
 * empty list for an ungated command (no gated name, or every segment head
 * a reader: a mention, never a run). Recall-first by design; the header's
 * numbered steps are the contract and its limits the recorded boundary.
 * Exported for the suite's table of pins.
 */
export function gatedScriptsIn(command: string): string[] {
	const names = new Set<string>();
	for (const match of command.matchAll(GATED_NAME_RE)) names.add(match[1]);
	if (names.size === 0) return [];
	for (const segment of command.split(SEGMENT_SPLIT_RE)) {
		const head = headOf(segment);
		if (head === undefined) continue;
		if (SCRIPT_CONFIRM_SET.has(head) || !READERS.has(head)) return [...names].sort();
	}
	return [];
}

/** What one gated bash command's check can see: the event, the ctx, the matcher's findings. */
interface ScriptEnv {
	event: ToolCallEvent;
	ctx: GateContext;
	command: string;
	names: string[];
}

/** The nested-call attribution that rides prompts, refusals, and logs. */
function nestedUnder(event: ToolCallEvent): string {
	return event.parentToolCallId !== undefined
		? ` (nested under tool call ${event.parentToolCallId})`
		: "";
}

/**
 * The confirm check: the one dialog. It names each gated script with its
 * spend line, so the user answering sees what the command spends or stops;
 * a nested call carries its parent attribution, so the user sees who is
 * spending the cluster time; and the full command text rides along, since
 * the user judges the command, not a summary of it. A refusal names the
 * gate so the model asks the user instead of retrying unprompted — the
 * refusal wording is pinned (this gate's suite, and the eval shape
 * assertions on the extension-strings surface class).
 */
const confirmCheck: GateCheck<ScriptEnv> = {
	name: "confirm",
	run: async ({ event, ctx, command, names }) => {
		const nested = event.parentToolCallId !== undefined;
		const message = [
			`Allow the command? It runs the fixed script${names.length === 1 ? "" : "s"} ${names.join(", ")}.`,
			// every name is a key of the table: the name regex derives from it
			...names.map((name) => `${name}: ${CONFIRM_ENTRIES.get(name)}`),
			...(nested ? [`The call comes from another tool (parent call ${event.parentToolCallId}).`] : []),
			command,
		].join("\n");
		const approved = await ctx.ui.confirm("theta script gate", message);
		return approved
			? { decision: "approved" as const }
			: {
					decision: "refused" as const,
					reason: `${names.join(", ")}${nestedUnder(event)} was refused by the script gate — ask the user to approve it in the confirm dialog, never retry it unprompted`,
				};
	},
};

/** The stack, in run order: the one check decides every gated command. */
const CHECKS: readonly GateCheck<ScriptEnv>[] = [confirmCheck];

/**
 * The gate as a `tool_call` handler. The gate judges only bash, and only a
 * string command: any other tool, or a command the event carries in
 * another shape, is not this gate's to judge — no dialog, no log line,
 * exactly like the submit gate's ungated calls. The injected sink is for
 * the suite; a session logs through the framework's default sink.
 */
export function createScriptGate(options: { log?: GateLogSink } = {}) {
	return async (
		event: ToolCallEvent,
		ctx: GateContext,
	): Promise<ToolCallEventResult | undefined> => {
		if (event.toolName !== "bash") return undefined;
		const command = event.input.command;
		if (typeof command !== "string") return undefined;
		const names = gatedScriptsIn(command);
		if (names.length === 0) return undefined;
		const decided = await runGateChecks(CHECKS, { event, ctx, command, names });
		if (decided === undefined) return undefined;
		writeGateDecision(ctx, options, {
			check: decided.check,
			verdict: decided.verdict,
			tool: event.toolName,
			toolCallId: event.toolCallId,
			parentToolCallId: event.parentToolCallId,
		});
		return decided.verdict.decision === "approved"
			? undefined
			: { block: true, reason: decided.verdict.reason };
	};
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", createScriptGate());
}
