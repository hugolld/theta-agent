import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { escapeRegExp } from "../helpers/escape-regexp.mjs";

/**
 * The per-capture leak sweep (issue #188, the B4 retro): the
 * institutional-fact classes the land step guards mechanically, one
 * registry instead of the hand-rolled sweeps every capture strike was
 * rewriting — B4's five-fixture pass missed "the HEBMU one" because its
 * `/hebmu/` pattern was case-sensitive. The registry encodes the house
 * distinction exactly (CLAUDE.md, the public-repo rule): cluster
 * ACCOUNTS, the SSH ALIAS token, and NODE NAMES never enter a committed
 * fixture; the cluster's bare name is public — ADR 0004 names it. The
 * login node's name (`workstation`) is generic English and stays with
 * the per-capture judgment, like bibliographic payloads: the sweep
 * covers only what a fixed pattern can hold.
 *
 * Spec #220 grows the reach in two directions. Node names are gpu- and
 * cpu-shaped. And the sweep learns the connection config the fixed
 * scripts read — the file `THETA_CLUSTER_CONFIG` names, else
 * `~/.config/theta/cluster.json` — as two per-run classes: `ssh-alias`
 * from the file's ssh_host and `account-path` from its runs_root. A host
 * without the file skips both, reported, the way the token-bytes class
 * tolerates a missing token file — keyless CI hosts and the rig have no
 * config, and the sweep must still pass there. Learned bytes never print:
 * the report names classes, files, and counts only.
 *
 * Consumers: `capture.mjs land` runs the sweep over the landed fixture
 * and its snapshot and fails the land on any hit (redo the sanitize,
 * never patch the evidence); the CLI sweeps landed fixtures on demand —
 * `node test/eval/leak-sweep.mjs [ids...]` defaults to all of them, for
 * the closeout round's independent pass — and `--dir <path>` sweeps a
 * live leg's evidence directory outside the rig the same way.
 */

/** One banned leak class: its report name and its fixed pattern. */
const LEAK_CLASSES = [
	{ name: "cluster-account", pattern: /\bu\d{7,}\b/ },
	{ name: "ssh-alias", pattern: /hebmu_cluster/i },
	{ name: "node-name", pattern: /\b(?:gpu|cpu)\d+\b/i },
];

export { LEAK_CLASSES };

/** The approved placeholder vocabulary — counted, never flagged. */
const PLACEHOLDER_PATTERN = /__REPO__|__RIG_HOME__|__HOST_[A-Z0-9_]+__/g;

// The connection config the fixed scripts read (`_common.py`'s
// config_path, mirrored): the sweep learns its private values at sweep
// time, so a hit names the same facts the scripts must never echo.
const CONFIG_ENV = "THETA_CLUSTER_CONFIG";
const CONFIG_DEFAULT = "~/.config/theta/cluster.json";

/**
 * The config file this sweep run learns from: the one `THETA_CLUSTER_CONFIG`
 * names, else the default under the home — a leading `~` expands the way
 * the scripts' expanduser does.
 */
export function clusterConfigFile() {
	const configured = process.env[CONFIG_ENV];
	const file =
		configured !== undefined && configured !== "" ? configured : CONFIG_DEFAULT;
	return file.startsWith("~") ? path.join(homedir(), file.slice(1)) : file;
}

/**
 * The learned classes for one sweep run: the config's ssh_host as a
 * case-insensitive `ssh-alias` literal and its runs_root as an exact
 * `account-path` literal — regex metacharacters escaped, empty values
 * ignored. `undefined` when the file is absent, unreadable, unparsable,
 * or not a JSON object — the caller reports the skip, exactly the way
 * readTokenBytes tolerates a missing token file; a sweep must still pass
 * on a host with no config.
 */
export function readLearnedClasses(configFile) {
	let payload;
	try {
		payload = JSON.parse(readFileSync(configFile, "utf8"));
	} catch {
		return undefined;
	}
	if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return undefined;
	const learned = [];
	const sshHost = typeof payload.ssh_host === "string" ? payload.ssh_host.trim() : "";
	if (sshHost !== "") {
		learned.push({ name: "ssh-alias", pattern: new RegExp(escapeRegExp(sshHost), "i") });
	}
	const runsRoot = typeof payload.runs_root === "string" ? payload.runs_root.trim() : "";
	if (runsRoot !== "") {
		learned.push({ name: "account-path", pattern: new RegExp(escapeRegExp(runsRoot)) });
	}
	return learned;
}

/**
 * The sweep's whole result: which banned classes hit, and the approved
 * placeholder count. The failure message's contract is the class name
 * only — token bytes ride the boolean, never a string. `learned` splices
 * the per-run classes in (readLearnedClasses' result); the callers read
 * the config, the sweep stays pure over its arguments.
 */
export function sweepBytes({ transcript, snapshot, tokenBytes, learned = [] }) {
	const hits = new Set();
	for (const text of [transcript, snapshot]) {
		if (text === undefined) continue;
		for (const { name, pattern } of [...LEAK_CLASSES, ...learned]) {
			if (pattern.test(text)) hits.add(name);
		}
		if (tokenBytes !== undefined && text.includes(tokenBytes)) hits.add("token-bytes");
	}
	const placeholderCount =
		(`${transcript ?? ""}${snapshot ?? ""}`.match(PLACEHOLDER_PATTERN) ?? []).length;
	// A `g` flag pattern is stateful — reset lastIndex so repeated sweeps
	// of growing text count from zero every call.
	PLACEHOLDER_PATTERN.lastIndex = 0;
	return { hits: [...hits], placeholderCount };
}

/**
 * The configured gateway token's bytes, or undefined — a fresh host
 * without the token file skips the token-bytes class (reported, never
 * silently). Read once; callers pass the bytes through.
 */
export function readTokenBytes(tokenFile) {
	try {
		return readFileSync(tokenFile, "utf8").trim();
	} catch {
		return undefined;
	}
}

/**
 * One report line, both CLI forms — the grammar the evidence quotes.
 * Class names, counts, and token state only; never any swept bytes.
 */
function reportLine(label, sweep, tokenBytes) {
	const classes = sweep.hits.length > 0 ? sweep.hits.join(",") : "none";
	const tokenState =
		tokenBytes === undefined ? "skipped" : sweep.hits.includes("token-bytes") ? "HIT" : "absent";
	return `${label}: leak-classes=${classes} placeholders=${sweep.placeholderCount} token-bytes=${tokenState}`;
}

/**
 * The per-run notices: which optional classes were guarded and which
 * skipped, with the file each was read from. The paths say where the
 * sweep looked — the learned values themselves never print.
 */
function reportNotices(tokenFile, tokenBytes, configFile, learned) {
	if (tokenBytes === undefined) {
		console.log(`token-bytes check skipped — no token file at ${tokenFile} on this host`);
	}
	if (learned === undefined) {
		console.log(`learned classes skipped — no readable cluster config at ${configFile}`);
	} else {
		const names = learned.map((entry) => entry.name).join(",") || "none";
		console.log(`learned classes ${names} (config ${configFile})`);
	}
}

/**
 * Every regular file under `root`, depth-first — transcripts, gate logs,
 * text, JSON. Symlinks stay out: evidence dirs are plain trees, and a
 * link could loop the walk or pull in unrelated trees.
 */
function* walkFiles(root) {
	for (const entry of readdirSync(root, { withFileTypes: true })) {
		const full = path.join(root, entry.name);
		if (entry.isDirectory()) yield* walkFiles(full);
		else if (entry.isFile()) yield full;
	}
}

/**
 * The live leg's form: sweep every file under an evidence directory, one
 * report line per file, and exit non-zero naming class and file on any
 * hit. An unreadable file is a failure too — a sweep that silently skips
 * a file it cannot read would hold the door open.
 */
function sweepDirectory(root) {
	let stats;
	try {
		stats = statSync(root);
	} catch {
		console.error(`leak sweep: cannot read the directory ${root}`);
		process.exitCode = 1;
		return;
	}
	if (!stats.isDirectory()) {
		console.error(`leak sweep: not a directory: ${root}`);
		process.exitCode = 1;
		return;
	}
	const configFile = clusterConfigFile();
	const learned = readLearnedClasses(configFile);
	const tokenFile = path.join(homedir(), ".theta-compute-token");
	const tokenBytes = readTokenBytes(tokenFile);
	const files = [...walkFiles(root)].sort();
	let failures = 0;
	const offenders = [];
	for (const file of files) {
		const label = path.relative(root, file);
		let transcript;
		try {
			transcript = readFileSync(file, "utf8");
		} catch {
			console.log(`${label}: unreadable`);
			offenders.push(`${label}: unreadable`);
			failures += 1;
			continue;
		}
		const sweep = sweepBytes({ transcript, tokenBytes, learned });
		console.log(reportLine(label, sweep, tokenBytes));
		if (sweep.hits.length > 0) {
			failures += 1;
			offenders.push(`${label}: ${sweep.hits.join(",")}`);
		}
	}
	console.log(`swept ${files.length} file(s) under ${root}`);
	reportNotices(tokenFile, tokenBytes, configFile, learned);
	if (failures > 0) {
		for (const offender of offenders) console.error(`leak sweep: ${offender}`);
		console.error(
			`leak sweep: ${failures} file(s) hit banned classes — redact before the evidence reaches a public surface`,
		);
		process.exitCode = 1;
	}
}

/**
 * The CLI: `node test/eval/leak-sweep.mjs [ids...]` sweeps landed
 * fixtures (default: all of them) and prints one report line per
 * fixture — the closeout round's independent pass in one command. Exit
 * 1 names every fixture that hit a banned class; the report's contract
 * is class names and counts, never bytes. `--dir <path>` sweeps an
 * evidence directory instead.
 */
function main() {
	const args = process.argv.slice(2);
	if (args[0] === "--dir") {
		if (args[1] === undefined || args.length > 2) {
			console.error("usage: node test/eval/leak-sweep.mjs --dir <path> | node test/eval/leak-sweep.mjs [ids...]");
			process.exitCode = 1;
			return;
		}
		sweepDirectory(args[1]);
		return;
	}
	const ids = args;
	const landed = readdirSync(new URL("./fixtures/", import.meta.url)).filter((name) =>
		existsSync(new URL(`./fixtures/${name}/session.jsonl`, import.meta.url)),
	);
	const targets = ids.length > 0 ? ids : landed;
	const tokenFile = path.join(homedir(), ".theta-compute-token");
	const tokenBytes = readTokenBytes(tokenFile);
	const configFile = clusterConfigFile();
	const learned = readLearnedClasses(configFile);
	let failures = 0;
	for (const id of targets) {
		const transcript = readFileSync(new URL(`./fixtures/${id}/session.jsonl`, import.meta.url), "utf8");
		const snapshotPath = new URL(`./snapshots/${id}.json`, import.meta.url);
		const snapshot = existsSync(snapshotPath) ? readFileSync(snapshotPath, "utf8") : undefined;
		const sweep = sweepBytes({ transcript, snapshot, tokenBytes, learned });
		console.log(reportLine(id, sweep, tokenBytes));
		if (sweep.hits.length > 0) failures += 1;
	}
	reportNotices(tokenFile, tokenBytes, configFile, learned);
	if (failures > 0) {
		console.error(`leak sweep: ${failures} fixture(s) hit banned classes — redo the sanitize, never patch the evidence`);
		process.exitCode = 1;
	}
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main();
}
