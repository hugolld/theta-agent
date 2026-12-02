import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
import { YAMLParseError } from "yaml";
import { GATEWAY_ANNOTATIONS } from "./fixtures/gateway/annotations.mjs";
import { childDirs } from "./helpers/child-dirs.mjs";
import { assertDescriptionBar } from "./helpers/description-bar.mjs";
import { escapeRegExp } from "./helpers/escape-regexp.mjs";
import { parseFrontmatter } from "./helpers/frontmatter.mjs";
import { sortedTreeFiles } from "./helpers/tree-walk.mjs";

// Seam guard for the shipped skills library (see test/manifest.test.mjs for
// the same philosophy): if these break, pi loads a skill wrong or the library
// has silently rotted — dropped files, stray copies, edited vendored content,
// or missing provenance. The expected list and content hashes are checked in
// at test/expected-skills.json; a re-sync updates both deliberately.
const skillsRoot = new URL("../skills/", import.meta.url);
const expected = JSON.parse(
	await readFile(new URL("expected-skills.json", import.meta.url), "utf8"),
);
// The pool pin (ADR 0008): expected-pool.json carries one entry per pool
// tree — `pack/slug` plus tree-sha256 — checked in and updated only by a
// pack re-sync, the expected-skills.json discipline one directory up.
const poolRoot = new URL("../pool/", import.meta.url);
const expectedPool = (
	JSON.parse(await readFile(new URL("expected-pool.json", import.meta.url), "utf8")).pool
).sort((a, b) => (a.name < b.name ? -1 : 1));

// Frontmatter is parsed by the same YAML engine pi itself runs (`yaml`, the
// package pi declares as a dependency — 2.9.x on both sides today), so what
// this suite sees is what pi sees. If pi ever moves to a different YAML
// engine or major, re-check this seam's parity claim. Values come back fully
// typed — `false` is a boolean, `1.5` a number — and invalid YAML throws,
// failing the suite loudly. That throw is the point
// of the seam (#22): pi's own failure mode is the silent one — it drops a
// skill whose frontmatter it cannot parse — so a construct the engine
// rejects must never reach a shipped SKILL.md. The parser itself lives at
// its shared home, test/helpers/frontmatter.mjs, since the replay net's
// surface digests became the second caller.

test("invalid frontmatter fails loudly under the real YAML engine", async () => {
	// The shape-contest hole (#22): a plain scalar with a `: ` sequence was
	// accepted by the subset parser while pi's real engine rejected it and
	// silently dropped the skill. This fixture pins that invalid frontmatter
	// throws here — the suite is the loud half of pi's silent drop.
	const invalid = await readFile(
		new URL("fixtures/frontmatter/invalid/SKILL.md", import.meta.url),
		"utf8",
	);
	// The class pin matters: parseFrontmatter also throws a plain Error when
	// the `---` fence is missing, and that throw must not satisfy this test.
	assert.throws(() => parseFrontmatter(invalid), YAMLParseError);
});

const shipped = childDirs(skillsRoot);

// Pool trees sit one level deeper (pack/skill); the enumeration is the same
// directory read, two passes.
const poolPacks = childDirs(poolRoot);
const poolTrees = poolPacks
	.flatMap((pack) =>
		childDirs(new URL(`${pack}/`, poolRoot)).map((slug) => `${pack}/${slug}`),
	)
	.sort();

// The hyphenated key is destructured once; everything downstream uses
// plain identifiers.
const { vendored, "self-authored": selfAuthored } = expected;
const expectedVendored = [...vendored].map((s) => s.name).sort();
const expectedSelfAuthored = [...selfAuthored].sort();
const expectedShipped = [...expectedVendored, ...expectedSelfAuthored].sort();

async function loadSkill(name, rootUrl = skillsRoot) {
	const markdown = await readFile(
		new URL(`${name}/SKILL.md`, rootUrl),
		"utf8",
	);
	return { markdown, frontmatter: parseFrontmatter(markdown) };
}

test("shipped skills equal the checked-in expected list", () => {
	assert.deepEqual(shipped, expectedShipped);
});

// The name rule stays here (skills only — templates take their name from
// the filename); the description bar moved to its shared home at its
// third caller, the demo prompt templates (#184's review round).
function assertNameAndDescription(label, frontmatter) {
	assert.match(
		frontmatter.name,
		/^[a-z0-9][a-z0-9-]{0,63}$/,
		`${label}: invalid skill name`,
	);
	assertDescriptionBar(label, frontmatter);
}

test("every skill carries a parseable SKILL.md with a valid name and description", async () => {
	for (const name of shipped) {
		const { frontmatter } = await loadSkill(name);
		assertNameAndDescription(name, frontmatter);
		assert.equal(
			frontmatter.name,
			name,
			`${name}: frontmatter name differs from directory`,
		);
	}
});

// Digest of a whole skill directory: sha256 over the sorted manifest of
// "relative-path file-digest" lines, recursing into subdirectories. Any byte
// change anywhere in a vendored tree moves this value. Built on the shared
// sorted walk (test/helpers/tree-walk.mjs): the flat file list regroups
// into the same nested per-directory manifests, values unchanged.
function treeDigest(dirUrl) {
	const files = sortedTreeFiles(fileURLToPath(dirUrl));
	const digestOf = (prefix) => {
		// Children of `prefix`, name-sorted with files and directories
		// interleaved — the order the shared walk guarantees.
		const children = new Map();
		for (const rel of files) {
			if (!rel.startsWith(prefix)) continue;
			const rest = rel.slice(prefix.length);
			const slash = rest.indexOf("/");
			children.set(rest.slice(0, slash === -1 ? rest.length : slash), slash === -1);
		}
		const manifest = [...children.keys()].sort((a, b) => (a < b ? -1 : 1)).map((name) =>
			children.get(name)
				? `${name} ${createHash("sha256").update(readFileSync(new URL(`${prefix}${name}`, dirUrl))).digest("hex")}`
				: `${name}/ ${digestOf(`${prefix}${name}/`)}`,
		);
		return createHash("sha256").update(manifest.join("\n")).digest("hex");
	};
	return digestOf("");
}

// Provenance rules, one home since the pool became the shape's second
// caller: the same six-line header, the same upstream, the same MIT.
function assertProvenance(label, provenance) {
	assert.ok(provenance, `${label}: metadata.provenance missing`);
	for (const field of ["upstream-repo", "release", "commit", "date", "license"]) {
		assert.equal(
			typeof provenance[field],
			"string",
			`${label}: provenance.${field} missing`,
		);
	}
	assert.match(provenance["upstream-repo"], /K-Dense-AI\/scientific-agent-skills/);
	assert.match(provenance.release, /^v\d+\.\d+\.\d+$/);
	assert.match(provenance.commit, /^[0-9a-f]{40}$/);
	assert.match(provenance.date, /^\d{4}-\d{2}-\d{2}$/);
	assert.match(provenance.license, /MIT/);
}

test("vendored skills carry full provenance and are hash-pinned", async () => {
	for (const skill of vendored) {
		const { frontmatter } = await loadSkill(skill.name);
		assertProvenance(skill.name, frontmatter.metadata?.provenance);
		// Content pin over the whole tree (SKILL.md, references, scripts,
		// assets): any edit fails CI; a re-sync updates the pin with the
		// provenance header.
		const digest = treeDigest(new URL(`${skill.name}/`, skillsRoot));
		assert.match(
			skill["tree-sha256"],
			/^[0-9a-f]{64}$/,
			`${skill.name}: tree-sha256 pin missing from expected-skills.json`,
		);
		assert.equal(
			digest,
			skill["tree-sha256"],
			`${skill.name}: content drifted from the pinned tree digest`,
		);
	}
});

test("pool trees equal the checked-in expected list", () => {
	assert.deepEqual(poolTrees, expectedPool.map((s) => s.name));
});

test("pool skills carry full provenance and are hash-pinned", async () => {
	for (const skill of expectedPool) {
		const { frontmatter } = await loadSkill(skill.name, poolRoot);
		assertProvenance(skill.name, frontmatter.metadata?.provenance);
		// The same content pin, pool-side: any byte edit in a pool tree
		// fails CI; a pack re-sync updates the pin (docs/agents/resync.md).
		const digest = treeDigest(new URL(`${skill.name}/`, poolRoot));
		assert.match(
			skill["tree-sha256"],
			/^[0-9a-f]{64}$/,
			`${skill.name}: tree-sha256 pin missing from expected-pool.json`,
		);
		assert.equal(
			digest,
			skill["tree-sha256"],
			`${skill.name}: content drifted from the pinned pool tree digest`,
		);
	}
});

test("pool skills follow the shipped name and description rules", async () => {
	const poolNames = [];
	for (const name of poolTrees) {
		const { frontmatter } = await loadSkill(name, poolRoot);
		assertNameAndDescription(name, frontmatter);
		assert.equal(
			frontmatter.name,
			name.split("/")[1],
			`${name}: frontmatter name differs from directory`,
		);
		poolNames.push(frontmatter.name);
	}
	// A pool skill named like a shipped skill would shadow it once a pack
	// loads beside the Tier-1 library — the union must stay unique.
	const all = [...shipped, ...poolNames].sort();
	assert.equal(
		new Set(all).size,
		all.length,
		"a skill name appears in both skills/ and pool/",
	);
});

// A self-authored skill as the expected list marks it: membership, the
// authorship marker, and no vendored provenance are asserted here, before
// the caller's own pins read the markdown.
async function loadSelfAuthoredSkill(name) {
	assert.ok(expectedSelfAuthored.includes(name), `${name} not marked self-authored in the expected list`);
	const { frontmatter, markdown } = await loadSkill(name);
	assert.equal(
		frontmatter.metadata?.authorship,
		"self-authored",
		`${name}: metadata.authorship must mark it self-authored`,
	);
	assert.equal(frontmatter.metadata?.provenance, undefined, `${name}: must not carry vendored provenance`);
	return { frontmatter, markdown };
}

test("the orchestrator is self-authored and walks the six-stage loop", async () => {
	const name = "theta-research-loop";
	const { markdown } = await loadSelfAuthoredSkill(name);
	// Anchored to the loop table rows so incidental prose (e.g. "experimental
	// design") cannot stand in for a missing stage.
	const stages = ["Frame", "Search", "Hypothesize", "Design", "Execute", "Report"];
	for (const [index, stage] of stages.entries()) {
		assert.match(
			markdown,
			new RegExp(`\\| ${index + 1}\\. ${stage}\\s*\\|`),
			`${name}: loop table row ${index + 1} (${stage}) missing`,
		);
	}
	for (const routed of ["`literature-review`", "`hypothesis-generation`"]) {
		assert.ok(
			markdown.includes(routed),
			`${name}: routing to ${routed} missing from the body`,
		);
	}
});

// The connector exit-code contract lives in three prose sites — the
// theta-lit-search SKILL.md table (model-facing doctrine), each script's
// module docstring (developer-facing), and docs/agents/connector-scripts.md
// (repo conventions). Nothing structural keeps them agreeing; this test does.
// The oracle below is the single source of truth: changing the contract means
// changing it here deliberately, in the same commit as the sites.
const EXIT_CODE_CONTRACT = [
	[0, "success"],
	[1, "usage"],
	[2, "transport"],
	[3, "api"],
	[4, "throttled"],
	[5, "credentials"],
];

// A Python module's docstring: the bytes between the first `"""` pair —
// the exit-code oracles' read (the connectors', the notebook recorder's,
// and the fixed scripts' prose site in every script). One function since
// the third caller; the two earlier reads were inline copies.
function pythonDocstring(source) {
	const open = source.indexOf('"""');
	return source.slice(open, source.indexOf('"""', open + 3));
}

// The (code, keyword) pairs a docstring's exit lines carry: two-space
// indent, the digit, two spaces, the keyword — the module contract's form.
const docstringExitCodes = (docstring) =>
	[...docstring.matchAll(/^ {2}(\d) {2}([A-Za-z-]+)/gm)].map((match) => [
		Number(match[1]),
		match[2].toLowerCase(),
	]);

test("the connector exit-code contract agrees across its three prose sites", async () => {
	// SKILL.md's table carries the full contract: exact code set, and the
	// first word of each meaning cell must be the code's keyword.
	const { markdown } = await loadSkill("theta-lit-search");
	const table = [...markdown.matchAll(/^\| (\d) \| ([A-Za-z-]+)/gm)].map(
		(match) => [Number(match[1]), match[2].toLowerCase()],
	);
	assert.deepEqual(
		table,
		EXIT_CODE_CONTRACT,
		"theta-lit-search: SKILL.md exit-code table drifted from the contract oracle",
	);

	// Each script's docstring repeats the codes it owns — a subset is fine
	// (only Semantic Scholar owns the credentials code today), a different
	// keyword for a shared code is not.
	const docstring = (script) =>
		readFile(new URL(`theta-lit-search/scripts/${script}`, skillsRoot), "utf8").then(pythonDocstring);
	for (const [script, owned] of [
		["pubmed.py", [0, 1, 2, 3, 4]],
		["arxiv.py", [0, 1, 2, 3, 4]],
		["semanticscholar.py", [0, 1, 2, 3, 4, 5]],
	]) {
		const codes = docstringExitCodes(await docstring(script)).filter(([code]) =>
			EXIT_CODE_CONTRACT.some(([ownedCode]) => ownedCode === code),
		);
		assert.deepEqual(
			codes.map(([code]) => code),
			owned,
			`${script}: docstring exit codes drifted`,
		);
		for (const [code, keyword] of codes) {
			assert.equal(
				keyword,
				EXIT_CODE_CONTRACT.find(([ownedCode]) => ownedCode === code)?.[1],
				`${script}: code ${code} keyword drifted`,
			);
		}
	}

	// The conventions note must name every code with its keyword (the
	// "5 (credentials ...)" paren form included).
	const note = await readFile(
		new URL("../docs/agents/connector-scripts.md", import.meta.url),
		"utf8",
	);
	for (const [code, keyword] of EXIT_CODE_CONTRACT) {
		assert.match(
			note,
			new RegExp(`\\b${code}\\s*\\(?\\s*${keyword}\\b`, "i"),
			`connector-scripts.md lost exit code ${code} (${keyword})`,
		);
	}
});

// The notebook recorder is not a connector — it makes no requests — so it
// shares only the codes that carry over (success, usage) and owns its failure
// domain: the notebook it cannot read or write. Same two prose sites as the
// connectors (SKILL.md table, script docstring), same drift guard.
const NOTEBOOK_EXIT_CODE_CONTRACT = [
	[0, "success"],
	[1, "usage"],
	[2, "notebook"],
];

test("the notebook recorder exit-code contract agrees across its two prose sites", async () => {
	const { markdown } = await loadSkill("theta-notebook");
	const table = [...markdown.matchAll(/^\| (\d) \| ([A-Za-z-]+)/gm)].map(
		(match) => [Number(match[1]), match[2].toLowerCase()],
	);
	assert.deepEqual(
		table,
		NOTEBOOK_EXIT_CODE_CONTRACT,
		"theta-notebook: SKILL.md exit-code table drifted from the contract oracle",
	);

	const source = await readFile(
		new URL("theta-notebook/scripts/notebook.py", skillsRoot),
		"utf8",
	);
	assert.deepEqual(
		docstringExitCodes(pythonDocstring(source)),
		NOTEBOOK_EXIT_CODE_CONTRACT,
		"notebook.py: docstring exit codes drifted",
	);
});

// The fixed scripts' exit-code contract (spec #220, ADR 0010): the six codes
// the connectors keep, their meanings re-read for a cluster — 3 is the
// remote command's failure and 4 stays reserved (no server holds a ceiling
// on this path). Same drift guard, one wider prose site than the
// connectors': every one of the five scripts owns the WHOLE contract, since
// each can refuse a precheck (1), fail to reach the cluster (2), see the
// remote command fail (3), and find the connection file unusable (5) — so
// each docstring must equal the oracle, not a subset. `_common.py` carries
// the contract once for the shared seam and is read the same way. The
// meaning cells differ per script; the (code, keyword) pairs do not.
const FIXED_SCRIPT_EXIT_CODE_CONTRACT = [
	[0, "success"],
	[1, "usage"],
	[2, "transport"],
	[3, "remote"],
	[4, "reserved"],
	[5, "credentials"],
];
const FIXED_SCRIPTS = ["stage.py", "submit.py", "status.py", "fetch.py", "cancel.py"];

test("the fixed scripts' exit-code contract agrees across its prose sites", async () => {
	const { markdown } = await loadSkill("hebmu-cluster-slurm");
	const table = [...markdown.matchAll(/^\| (\d) \| ([A-Za-z-]+)/gm)].map(
		(match) => [Number(match[1]), match[2].toLowerCase()],
	);
	assert.deepEqual(
		table,
		FIXED_SCRIPT_EXIT_CODE_CONTRACT,
		"hebmu-cluster-slurm: SKILL.md exit-code table drifted from the contract oracle",
	);

	for (const script of ["_common.py", ...FIXED_SCRIPTS]) {
		const source = await readFile(new URL(`hebmu-cluster-slurm/scripts/${script}`, skillsRoot), "utf8");
		assert.deepEqual(
			docstringExitCodes(pythonDocstring(source)),
			FIXED_SCRIPT_EXIT_CODE_CONTRACT,
			`${script}: docstring exit codes drifted from the whole contract`,
		);
	}

	// The conventions note's fixed-script bullet names every code with its
	// keyword, the connectors' paren form included.
	const note = await readFile(
		new URL("../docs/agents/connector-scripts.md", import.meta.url),
		"utf8",
	);
	const bullet = note.split("\n").find((line) => line.startsWith("- **The `hebmu-cluster-slurm` fixed scripts"));
	assert.ok(bullet, "connector-scripts.md lost the fixed-scripts bullet — the anchor wording changed");
	for (const [code, keyword] of FIXED_SCRIPT_EXIT_CODE_CONTRACT) {
		assert.match(
			bullet,
			new RegExp(`\\b${code}\\s*\\(?\\s*${keyword}\\b`, "i"),
			`connector-scripts.md's fixed-scripts bullet lost exit code ${code} (${keyword})`,
		);
	}
});

// The hebmu-cluster-slurm skill's doctrine (spec #220): the pieces the
// model-visible surface must carry for the script gate and the recorder to
// hold — the confirmed pair and the ungated trio, the five-step lifecycle
// in order, the connection file's two spellings, the poll discipline, and
// the recorded limit. Anchored to the section headings and the claims'
// openings: a reworded claim fails until its anchor is re-pinned
// deliberately, the exit-code table's strictness class. The confirmed pair
// is cross-checked against the gate's own set (jiti-loaded, the loader pi
// runs extensions with): a script joining the confirm set reds the prose
// here by name, in the same strike.
const jitiScriptGate = createJiti(import.meta.url);
const { SCRIPT_CONFIRM_SET } = await jitiScriptGate.import("../extensions/script-gate.ts");

// One `## Section` of a skill's markdown, or undefined — the heading is
// the anchor, so an emptied section cannot borrow a later passage.
function skillSection(markdown, heading) {
	const match = new RegExp(`## ${escapeRegExp(heading)}\\n([\\s\\S]*?)(?=\\n## |$)`).exec(markdown);
	return match?.[1];
}

test("the hebmu-cluster-slurm skill is self-authored and carries the fixed-script doctrine", async () => {
	const name = "hebmu-cluster-slurm";
	const { markdown } = await loadSelfAuthoredSkill(name);

	// The gate section: the confirmed pair opens the claim, the ungated
	// trio closes it — and the pair is exactly the gate's confirm set.
	const gate = skillSection(markdown, "The script gate");
	assert.ok(gate, `${name}: the script gate section is gone — the anchor heading changed`);
	const confirmed = /^\s*`((?:[a-z_]+\.py)` and `(?:[a-z_]+\.py)`) are destructive/m.exec(gate);
	assert.ok(confirmed, `${name}: the gate section's opening no longer names the confirmed pair`);
	assert.deepEqual(
		[...`${confirmed[1]}`.matchAll(/([a-z_]+\.py)/g)].map((m) => m[1]).sort(),
		[...SCRIPT_CONFIRM_SET].sort(),
		`${name}: the confirmed pair the prose names is not the script gate's confirm set`,
	);
	assert.match(
		gate,
		/\n`stage\.py`, `status\.py`, and `fetch\.py` run ungated\.\s*$/,
		`${name}: the gate section's ungated trio is gone`,
	);

	// The lifecycle lists the five scripts in order — the stage, submit,
	// status, fetch, cancel sequence the loop walks.
	const lifecycle = /```bash\n(python3 scripts\/stage\.py[\s\S]*?)```/.exec(markdown)?.[1];
	assert.ok(lifecycle, `${name}: the lifecycle code block is gone — it no longer opens on stage.py`);
	assert.deepEqual(
		[...lifecycle.matchAll(/scripts\/([a-z_]+\.py)/g)].map((m) => m[1]),
		FIXED_SCRIPTS,
		`${name}: the lifecycle block no longer lists the five scripts in order`,
	);

	// The connection file's two spellings, in the section that introduces it.
	const before = skillSection(markdown, "Before the first call");
	assert.ok(before, `${name}: the "Before the first call" section is gone`);
	assert.ok(
		before.includes("`~/.config/theta/cluster.json`"),
		`${name}: the default connection file path is gone from "Before the first call"`,
	);
	assert.ok(
		before.includes("`THETA_CLUSTER_CONFIG`"),
		`${name}: the THETA_CLUSTER_CONFIG override is gone from "Before the first call"`,
	);

	// The poll discipline forbids looping.
	const poll = skillSection(markdown, "Poll discipline");
	assert.ok(poll, `${name}: the "Poll discipline" section is gone`);
	assert.match(poll, /One status call per check/, `${name}: the one-call-per-check rule is gone`);
	assert.match(poll, /never loop/, `${name}: the poll discipline no longer forbids looping`);

	// The boundaries section states the recorded limit (the claim wraps
	// across a line in the markdown, so the words match across whitespace).
	const boundaries = skillSection(markdown, "Boundaries");
	assert.ok(boundaries, `${name}: the "Boundaries" section is gone`);
	assert.match(
		boundaries,
		/A session could hand-write its\s+own ssh command/,
		`${name}: the boundaries section no longer states the hand-written-ssh limit`,
	);
	assert.match(
		boundaries,
		/That is a recorded limit \(ADR 0010\)/,
		`${name}: the boundaries section no longer marks the limit as recorded`,
	);
});

// The gateway tool names in prose follow the annotation oracle (spec
// #122, #120's candidate 2): the oracle's fourth consumer. #121 closed
// the machine chain — wire, listing, typed-tool asserts, stub, pin; this
// is the prose half. The skill, the README, and the glossary name the
// gateway's tools inside claims (which calls prompt, which never do),
// and a flipped or renamed row must reach those sentences the way it
// already reaches the stub. Pinned: extracted name and classification
// sets. Not pinned: claim semantics — a passage can name the right tools
// and lie about them (#122's recorded residual). The anchors are the
// claim-shaped enumerations, not line numbers; a reworded enumeration
// fails until its anchor is re-pinned deliberately — the exit-code
// table's strictness class. Prose naming gateway tools joins here in the
// same strike that lands it.

// One spelling of a backticked snake_case name — gateway tool names are
// snake_case — shared by every extractor below; camelCase
// (`parentToolCallId`) and hyphenated (`theta-notebook`) tokens stay
// outside the extracts on purpose.
const SNAKE_NAME = "[a-z][a-z0-9_]*";
// One backticked token — the whole-token extracts below share this
// spelling; the call-shaped scan (`name(`) keeps its own, no closing
// backtick.
const SNAKE_TOKEN = "`" + SNAKE_NAME + "`";
// An enumeration's run must open the claim's remainder (leading
// whitespace only), so an emptied passage cannot borrow a later
// enumeration — it fails loudly instead (the review round's fix).
const SNAKE_ENUMERATION = new RegExp(
	"^(?:" + SNAKE_TOKEN + "(?:,\\s+(?:and\\s+)?" + SNAKE_TOKEN + ")*)",
);
// Sorted: every comparison below is a deepEqual against a sorted oracle
// set.
const snakeBackticked = (text) =>
	[...text.matchAll(new RegExp(SNAKE_TOKEN, "g"))].map((match) => match[0].slice(1, -1)).sort();

// An anchor's loss is a re-pin, never a silent pass — the shared tail of
// every anchor-gone failure below.
const ANCHOR_CHANGED = " — the anchor wording changed; re-pin it deliberately";

// The enumeration a claim introduces ("every destructive gateway call —
// `a`, `b`, and `c`"): the claim text first, then the run it opens.
const claimEnumeration = (text, claim, surface) => {
	const at = text.indexOf(claim);
	assert.ok(at !== -1, `${surface}: the claim "${claim.trim()}" is gone${ANCHOR_CHANGED}`);
	const run = text.slice(at + claim.length).replace(/^\s+/, "").match(SNAKE_ENUMERATION);
	assert.ok(run, `${surface}: no backticked enumeration opens "${claim.trim()}"${ANCHOR_CHANGED}`);
	return snakeBackticked(run[0]);
};

// The parenthetical that hands a claim its names ("Read-only calls
// (`a`, `b`) run without prompts"): the anchor is the phrase after the
// closing paren.
const parentheticalBefore = (text, after, surface) => {
	const match = text.match(new RegExp(`\\(([^)]*)\\) ${escapeRegExp(after)}`));
	assert.ok(match, `${surface}: the parenthetical before "${after}" is gone${ANCHOR_CHANGED}`);
	return snakeBackticked(match[1]);
};

// The oracle's classified name sets, sorted — the equality targets.
const namesWhere = (owns) =>
	GATEWAY_ANNOTATIONS.filter(owns).map((row) => row.name).sort();

// Nothing may survive the predicate: offenders fail loudly, comma-joined
// — the shared shape of every empty-filter assert below (call-shaped
// existence, the subset claims, composition, Tier-2). The predicate
// rides the call site, so the membership polarity stays visible there.
const assertEmptyWhere = (names, where, message) => {
	const offenders = names.filter(where);
	assert.deepEqual(offenders, [], `${message}: ${offenders.join(", ")}`);
};

test("the gateway tool names in prose agree with the annotation oracle", async () => {
	const destructive = namesWhere((row) => row.annotations.destructiveHint);
	const readOnly = namesWhere((row) => row.annotations.readOnlyHint);
	const known = new Set(GATEWAY_ANNOTATIONS.map((row) => row.name));

	const { markdown: skill } = await loadSkill("theta-compute");

	// Call-shaped existence, whole file: every `tool(` instruction names
	// a tool the oracle knows, so a rename or removal stops teaching
	// stale calls (six today).
	const callShaped = [...skill.matchAll(new RegExp("`(" + SNAKE_NAME + ")\\(", "g"))].map(
		(match) => match[1],
	);
	assertEmptyWhere(
		callShaped,
		(name) => !known.has(name),
		"theta-compute: call-shaped names no oracle tool knows",
	);

	// Completeness claims: the enumeration that claims to name the whole
	// set equals the oracle set — a fourth destructive tool or a fifth
	// read-only one crosses here the same way a rename does.
	const gateSet = claimEnumeration(skill, "destructive gateway call — ", "theta-compute gate section");
	assert.deepEqual(
		gateSet,
		destructive,
		`theta-compute: the destructive enumeration is not the oracle's destructive set (${destructive.join(", ")})`,
	);

	const monitoringSet = parentheticalBefore(skill, "and staging run without", "theta-compute gate section");
	assert.deepEqual(
		monitoringSet,
		readOnly,
		`theta-compute: the read-only enumeration is not the oracle's readOnly set (${readOnly.join(", ")})`,
	);

	const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
	assert.deepEqual(
		parentheticalBefore(readme, "prompt you for confirmation", "README gateway setup"),
		destructive,
		`README: the confirmation parenthetical is not the oracle's destructive set (${destructive.join(", ")})`,
	);

	const glossary = await readFile(new URL("../GLOSSARY.md", import.meta.url), "utf8");
	const submitGateEntry = glossaryEntry(glossary, "Submit gate");
	assert.ok(submitGateEntry, "GLOSSARY: the Submit gate entry is gone");
	assert.deepEqual(
		claimEnumeration(submitGateEntry, "destructive calls — ", "GLOSSARY Submit gate entry"),
		destructive,
		`GLOSSARY: the confirm-set enumeration is not the oracle's destructive set (${destructive.join(", ")})`,
	);

	// Example claims: passages that name some destructive tools without
	// claiming the whole set — every name they carry must still be one.
	// (An emptied claim fails loudly in claimEnumeration; an emptied
	// bounds section still passes here vacuously — #122's residual.)
	const cancelBullet = claimEnumeration(skill, "Never call ", "theta-compute poll discipline");
	const boundsSection = /## The server-side bounds\n([\s\S]*?)(?=\n## )/.exec(skill)?.[1];
	assert.ok(
		boundsSection,
		"theta-compute: the server-side bounds section is gone — the anchor heading changed",
	);
	const boundsNames = snakeBackticked(boundsSection);
	for (const [surface, names] of [
		["theta-compute poll discipline", cancelBullet],
		["theta-compute server-side bounds", boundsNames],
	]) {
		assertEmptyWhere(
			names,
			(name) => !destructive.includes(name),
			`${surface}: names tools the oracle does not mark destructive`,
		);
	}

	// Composition, pinned: the call-shaped mentions plus the anchored
	// passages name every oracle row — a new tool reaches the prose in
	// the same strike it reaches the oracle, or this names it.
	const named = new Set([...callShaped, ...gateSet, ...monitoringSet, ...cancelBullet, ...boundsNames]);
	assertEmptyWhere(
		GATEWAY_ANNOTATIONS.map((row) => row.name),
		(name) => !named.has(name),
		"theta-compute: oracle rows no enrolled prose names — a new tool joins the prose in the same strike",
	);
});

// Tier-2 infra per ADR 0001 / spec #5: K-Dense's compute stack is excluded —
// theta-compute replaces it in M4. If one of these names ever ships, the
// tiers have been crossed by accident.
const TIER2_INFRA_NAMES = [
	"modal",
	"ray",
	"slurm",
	"kubernetes",
	"docker",
	"terraform",
	"get-available-resources",
	"ginkgo-cloud-lab",
	"benchling-integration",
	"dnanexus-integration",
];

test("no Tier-2 infra skills ship", () => {
	assertEmptyWhere(shipped, (name) => TIER2_INFRA_NAMES.includes(name), "Tier-2 infra skills must not ship");
});

// Glossary discipline, with GLOSSARY.md as the single source of truth: the
// _Avoid_ synonyms must not surface in self-authored prose, and every
// headword must describe language the docs actually use. Vendored trees are
// exempt — upstream voice by design. Banned terms use hyphen-guarded
// boundaries so legitimate hyphenated compounds (e.g. "re-syncs") do not
// match a banned single word; headword usage uses plain word boundaries so
// "tier" matches the "Tier-1" compounds the docs actually write.
const scanSurfaces = [
	"README.md",
	"CLAUDE.md",
	// extensions/theta.ts carries the /theta status strings — milestone prose
	// that drifted silently outside the scan until the S6 retro joined it.
	"extensions/theta.ts",
	"skills/theta-research-loop/SKILL.md",
	"skills/theta-lit-search/SKILL.md",
	"skills/theta-lit-search/references/pubmed.md",
	"skills/theta-lit-search/references/arxiv.md",
	"skills/theta-lit-search/references/semantic-scholar.md",
	"skills/theta-notebook/SKILL.md",
	// The gateway skill carries the compute doctrine and its headwords.
	"skills/theta-compute/SKILL.md",
	// The HEBMU-first compute path's skill carries the fixed-script and
	// script-gate headwords' working vocabulary (spec #220, ADR 0010).
	"skills/hebmu-cluster-slurm/SKILL.md",
	// ADRs that introduce glossary vocabulary are scan surfaces — ADR 0001
	// the M1 vendoring headwords, ADR 0003 the M3 provenance headwords,
	// ADR 0004 the M4 compute headwords. ADR 0002 is the one argued
	// exception, in PROSE_EXCEPTIONS below the converse test.
	"docs/adr/0001-vendor-k-dense-skills-verbatim.md",
	"docs/adr/0003-provenance-is-a-project-notebook.md",
	"docs/adr/0004-compute-is-a-native-mcp-server.md",
	// ADR 0005 carries the clean-room headword; the rig's own prose lives in
	// dogfood.md's clean-room section, already a scan surface.
	"docs/adr/0005-dogfood-runs-in-a-clean-room-rig.md",
	// ADR 0006 carries the submit-capability headword (M5's safety gates).
	"docs/adr/0006-a-server-held-capability-bounds-submits.md",
	// ADR 0007 carries the M6 eval headwords (eval suite, replay net,
	// benchmark suite, workspace-as-oracle, eval capture).
	"docs/adr/0007-the-eval-suite-is-a-custom-two-layer-harness.md",
	// ADR 0008 carries the pool headwords (skill pool, domain pack).
	"docs/adr/0008-the-skill-pool-is-a-vendored-project-scoped-library.md",
	// ADR 0009 carries the routing headwords (model routing, model pool).
	"docs/adr/0009-model-routing-is-a-theta-extension-on-pi-virtual-models.md",
	// ADR 0010 carries the compute-split headwords (HEBMU-first compute path,
	// fixed script, script gate).
	"docs/adr/0010-hebmu-first-compute-is-a-skill-with-fixed-ssh-slurm-scripts.md",
	// pool/index.md is the pool's self-authored face — the class column's
	// working vocabulary and the headwords above.
	"pool/index.md",
	// The gateway README carries the compute headwords' working vocabulary
	// (compute gateway, audit line) through the M4 strikes.
	"gateway/README.md",
	// connector-scripts.md carries the connector headwords' working
	// vocabulary, extended by the M4 job-record strike to the evidence-item
	// and gateway vocabulary.
	"docs/agents/connector-scripts.md",
	// dogfood.md carries the Attestation leg headword — the auditor's legs
	// and their registry are its working vocabulary.
	"docs/agents/dogfood.md",
	// demo.md carries the demo slice's working vocabulary — the notebook,
	// gateway, and rig headwords the seminar script narrates (M7a demo
	// slice, 2026-11-17).
	"docs/agents/demo.md",
	// eval.md carries the replay-net working vocabulary (eval suite, replay
	// net, eval capture, benchmark suite) since the M6 tracer.
	"docs/agents/eval.md",
	// pi-transcript-schema.md carries the Codemode headword's working
	// vocabulary since the M5 S2 nestedCalls strike.
	"docs/agents/pi-transcript-schema.md",
	// resync.md carries the vendoring headwords' working vocabulary
	// (Vendored skill, Provenance header, Re-sync).
	"docs/agents/resync.md",
	// extensions/submit-gate.ts carries the Submit gate headword's working
	// vocabulary — the confirm dialog's title and the refusal/drift reasons.
	"extensions/submit-gate.ts",
	// extensions/plan-review-gate.ts carries the Plan-review gate headword's
	// working vocabulary — the dialog title, the durable-approval rule, and
	// the refusal reasons (spec #203).
	"extensions/plan-review-gate.ts",
	// extensions/script-gate.ts carries the Script gate headword's working
	// vocabulary — the confirm dialog's title, the spend lines, and the
	// refusal reason (spec #220).
	"extensions/script-gate.ts",
	// extensions/lib/gate-framework.ts and extensions/lib/plan-object.ts
	// carry the same stop's working vocabulary — the framework's extraction
	// home and the plan object's TS side (spec #203).
	"extensions/lib/gate-framework.ts",
	"extensions/lib/plan-object.ts",
	// extensions/skill-pool.ts carries the pool headwords' working vocabulary
	// (skill pool, domain pack) — the status table, the toggle replies, and
	// the diagnosis block.
	"extensions/skill-pool.ts",
	// extensions/notebook-cards.ts carries the notebook headwords' working
	// vocabulary (provenance entry, evidence grade) — the card's field
	// mapping and its rendered lines (spec #178).
	"extensions/notebook-cards.ts",
	// extensions/notebook-command.ts carries the same notebook headwords'
	// working vocabulary — the table's header, rows, and evidence lines
	// (spec #182).
	"extensions/notebook-command.ts",
	// extensions/roadmap-command.ts carries the Web workbench headword —
	// the reviewed card's beat title and the command's description (spec
	// #186).
	"extensions/roadmap-command.ts",
	// extensions/model-routing.ts carries the routing headwords (model routing, model pool) in its header comment.
	"extensions/model-routing.ts",
	"test/manifest.test.mjs",
	"test/skills-library.test.mjs",
];
const scanSurfaceText = await Promise.all(
	scanSurfaces.map(async (surface) => [
		surface,
		await readFile(new URL(`../${surface}`, import.meta.url), "utf8"),
	]),
);
const scanText = scanSurfaceText.map(([, text]) => text).join("\n");
const glossary = await readFile(new URL("../GLOSSARY.md", import.meta.url), "utf8");

function wordPattern(core, hyphenGuarded) {
	const escaped = escapeRegExp(core).replace(/\s+/g, "\\s+");
	const [start, end] = hyphenGuarded ? ["(?<![\\w-])", "(?![\\w-])"] : ["\\b", "\\b"];
	return new RegExp(`${start}${escaped}s?${end}`, "i");
}

// The glossary's headwords, one parse shared by all three directions of
// the discipline: usage (every headword describes language the docs use),
// coverage (every prose file carrying a headword is a scan surface), and
// provenance (every non-grandfathered headword names its deciding
// artifact).
function glossaryHeadwords(markdown) {
	const headwords = [];
	for (const line of markdown.split(/\r?\n/)) {
		const match = /^\*\*(.+)\*\*:$/.exec(line.trim());
		if (match) headwords.push(match[1]);
	}
	return headwords;
}

// The whole entry block — headword line, definition, _Avoid_ line — for
// one headword, or undefined. The Submit gate enumeration and the
// provenance direction both read from it.
function glossaryEntry(markdown, headword) {
	return markdown
		.split(/^(?=\*\*.+\*\*:)/m)
		.find((block) => block.startsWith(`**${headword}**:`));
}

function glossaryAvoidTerms(markdown) {
	const terms = [];
	for (const line of markdown.split(/\r?\n/)) {
		const match = /^_Avoid_: (.*)$/.exec(line.trim());
		if (!match) continue;
		// Split on top-level commas, then drop the parenthetical glosses.
		const parts = [];
		let depth = 0;
		let current = "";
		for (const ch of match[1]) {
			if (ch === "(") depth++;
			if (depth === 0 && ch === ",") {
				parts.push(current);
				current = "";
				continue;
			}
			if (ch === ")") depth--;
			current += ch;
		}
		parts.push(current);
		for (const part of parts) {
			const term = part.replace(/\s*\([^)]*\)/g, "").trim();
			if (term) terms.push(term);
		}
	}
	return terms;
}

// The avoid-term scan's offenders, each named by surface and line: the
// failure message is the check's UI — the term alone sent the S1 fixer
// grepping, and the first grep missed docs/agents entirely.
function avoidOffenders(surfaceText, glossaryText) {
	const terms = glossaryAvoidTerms(glossaryText);
	const offenders = [];
	for (const [surface, text] of surfaceText) {
		for (const term of terms) {
			const pattern = wordPattern(term, true);
			for (const [index, line] of text.split(/\r?\n/).entries()) {
				if (pattern.test(line)) offenders.push(`${surface}:${index + 1} — ${term}`);
			}
		}
	}
	return offenders;
}

test("self-authored prose keeps the glossary's _Avoid_ terms out", () => {
	const offenders = avoidOffenders(scanSurfaceText, glossary);
	assert.deepEqual(
		offenders,
		[],
		`_Avoid_ terms found in self-authored files: ${offenders.join("; ")}`,
	);
});

test("an avoid-term failure names the surface and the line", () => {
	// The green tree never exercises the offenders loop; this pins the
	// message's shape — place first, term second — against a synthetic
	// glossary and surface pair. The terms are invented: this file is
	// itself a scan surface, so the fixture must not speak a real ban.
	const glossaryText = "**Fake headword**:\na definition\n_Avoid_: florblewort, gnarly capstan\n";
	const offenders = avoidOffenders(
		[
			["docs/fake.md", "line one\nthe florblewort is spent\nline three"],
			["docs/other.md", "gnarly capstan mentioned"],
		],
		glossaryText,
	);
	assert.deepEqual(offenders, ["docs/fake.md:2 — florblewort", "docs/other.md:1 — gnarly capstan"]);
});

test("every glossary headword describes language the docs use", () => {
	const unused = [];
	for (const headword of glossaryHeadwords(glossary)) {
		for (const word of headword.toLowerCase().split(/\s+/)) {
			const stem = word.replace(/s$/, "");
			if (!wordPattern(stem, false).test(scanText)) unused.push(word);
		}
	}
	assert.deepEqual(
		unused,
		[],
		`glossary headword words with no usage in self-authored docs: ${unused.join(", ")}`,
	);
});

// The provenance direction: a headword's definition names the artifact that
// decided or shipped it — "ADR NNNN decides it." while unshipped, "ships
// it." once landed (Spec #NNNN and the bare milestone forms are house
// shapes too). The grandfather list below predates the convention and only
// shrinks: a new headword joins the requirement by staying off it, and the
// converse test makes the list verify itself (#105's shape) — an entry
// that gains a sentence must leave. The rule stayed judgement-side through
// #128: two review passes judged "mixed precedent" by anecdote until a
// census ran — this check is the census, and the failure message is its
// printout.
const provenanceSentence = /(ADR \d{4}|Spec #\d+|M\d+) (ships|decides) it\b/;
const provenanceGrandfathered = new Set([
	"Skill tiers",
	"Vendored skill",
	"Provenance header",
	"Orchestrator",
	"Connector skill",
	"Re-sync",
	"Tracer",
	"Provenance entry",
	"Evidence item",
	"Evidence grade",
	"Attestation leg",
	"Session evidence",
	"Command guard",
	"Staging root",
	"Template registry",
	"Gateway skill",
	"Job record",
	"Submit gate",
	"Codemode",
	"Durable run",
]);

function hasProvenanceSentence(headword) {
	const entry = glossaryEntry(glossary, headword);
	return Boolean(entry) && provenanceSentence.test(entry.split(/\r?\n/)[1]);
}

test("a headword outside the grandfather list carries a provenance sentence", () => {
	const missing = glossaryHeadwords(glossary).filter(
		(headword) => !provenanceGrandfathered.has(headword) && !hasProvenanceSentence(headword),
	);
	assert.deepEqual(
		missing,
		[],
		`headwords without a provenance sentence (name the deciding artifact — "ADR NNNN decides it." — or grandfather the entry): ${missing.join(", ")}`,
	);
});

test("a grandfathered headword stays sentence-free until it leaves the list", () => {
	const stale = [...provenanceGrandfathered].filter(hasProvenanceSentence);
	assert.deepEqual(
		stale,
		[],
		`grandfathered headwords now carry a provenance sentence — remove them from the list: ${stale.join(", ")}`,
	);
});

// The list verifies itself (the S2 retro, #105): prose that carries
// glossary vocabulary joins the scan in the same strike that lands it.
// The rule lived as CLAUDE.md prose since the S1 retro and the omission
// struck anyway — gateway/README.md first, pi-transcript-schema.md next —
// and both times a review round caught what no check did. This is the
// converse direction: every self-authored prose file that uses a headword
// PHRASE must be a scan surface. The walk is prose only — markdown docs,
// the extension sources (their user-facing strings are the theta.ts
// precedent), and the self-authored skill trees; vendored trees stay
// upstream voice, test files are the rule's own enforcers, and
// GLOSSARY.md is the vocabulary itself. A deliberate exception argues
// for its place here, beside the list that names it.
const PROSE_EXCEPTIONS = new Set([
	// ADR 0002 predates the Connector skill headword, and its title argues
	// the ban by naming the retired term itself — an ADR may quote what it
	// retires, so it stays off the avoid-term scan while the converse test
	// above knows its name. (This comment names no ban: this file is a scan
	// surface, and the fixture discipline holds here too.)
	"docs/adr/0002-connectors-are-skills-not-registered-tools.md",
]);
const proseFiles = await (async () => {
	const root = new URL("../", import.meta.url);
	const files = [];
	// Environment trees are not self-authored prose — the dogfood runs
	// leave .venv* and __pycache__ inside skill trees, and gateway/ carries
	// its own virtualenv; skipping them is the walk's own rule, not a
	// per-call workaround (the ban's first run caught a fastmcp README).
	const skipDir = (name) =>
		name === ".git" || name === "node_modules" || name === "__pycache__" ||
		name === "audit" || name.startsWith(".venv");
	const addTree = async (dir, keep) => {
		// sorted like treeDigest: the walk's order is the failure message's
		const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
			a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
		);
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (!skipDir(entry.name)) await addTree(new URL(`${entry.name}/`, dir), keep);
			} else if (keep(entry.name)) {
				files.push(decodeURIComponent(new URL(entry.name, dir).href.slice(root.href.length)));
			}
		}
	};
	await addTree(new URL("../docs/", import.meta.url), (n) => n.endsWith(".md"));
	await addTree(new URL("../extensions/", import.meta.url), (n) => n.endsWith(".ts"));
	await addTree(new URL("../prompts/", import.meta.url), (n) => n.endsWith(".md"));
	for (const skill of expectedSelfAuthored) {
		await addTree(new URL(`../skills/${skill}/`, import.meta.url), (n) => n.endsWith(".md"));
	}
	files.push("gateway/README.md", "README.md", "CLAUDE.md", "pool/index.md");
	return files;
})();

test("self-authored prose carrying glossary vocabulary is a scan surface", async () => {
	const headwords = glossaryHeadwords(glossary);
	const listed = new Set(scanSurfaces);
	const missing = [];
	for (const file of proseFiles) {
		if (listed.has(file) || PROSE_EXCEPTIONS.has(file)) continue;
		const text = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
		const carried = headwords.filter((h) => wordPattern(h, false).test(text));
		if (carried.length > 0) missing.push(`${file} — ${carried.join(", ")}`);
	}
	assert.deepEqual(
		missing,
		[],
		`prose files carrying glossary headwords but not scan surfaces (join the list or argue the exception): ${missing.join("; ")}`,
	);
});

// The ban reads the whole walk, not only the list: a file carrying an
// _Avoid_ term while using no headword phrase (the coverage test's blind
// side) is still self-authored prose, and the rule bans the term there.
test("the _Avoid_ ban covers every walked prose file", async () => {
	const offenders = avoidOffenders(scanSurfaceText, glossary);
	const listed = new Set(scanSurfaces);
	for (const file of proseFiles) {
		if (PROSE_EXCEPTIONS.has(file) || listed.has(file)) continue; // argued / already scanned
		const text = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
		offenders.push(...avoidOffenders([[file, text]], glossary));
	}
	offenders.sort();
	assert.deepEqual(
		offenders,
		[],
		`_Avoid_ terms found in self-authored files: ${offenders.join("; ")}`,
	);
});

// The coinage direction (#139, from #128's retro): an ADR marks `(GLOSSARY)`
// on its central coinage only; other bolded terms stand bare. The rule lived
// as domain.md prose and the #128 author misread it with the file in context
// — a sub-agent's exemplar walk recovered the marker — so the census moves
// suite-side beside its siblings. The map is the census: ADR number → the
// coinages it marks. 0001 predates the discipline and carries no marker —
// the argued exception, named here like PROSE_EXCEPTIONS above.
const ADR_COINAGE_EXCEPTIONS = new Set(["0001"]);
const ADR_COINAGES = new Map([
	["0002", ["connector skill"]],
	["0003", ["project notebook"]],
	["0004", ["compute gateway"]],
	["0005", ["clean-room rig"]],
	["0006", ["Submit gate", "submit capability"]],
	["0007", ["eval suite"]],
	["0008", ["skill pool", "domain pack"]],
	["0009", ["model routing", "model pool"]],
	["0010", ["HEBMU-first compute path", "fixed script", "script gate"]],
]);

async function adrFiles() {
	const names = await readdir(new URL("../docs/adr/", import.meta.url));
	return names.filter((name) => name.endsWith(".md")).sort();
}

// One line, one relation: the coinage shares the line with its `(GLOSSARY)`
// marker — 0006's Context marks "the Submit gate, a client-side pi
// permission extension (GLOSSARY)", the marker riding the appositive — so
// the line, not the marked phrase, is the honest granularity. What the
// line-level check cannot see is which phrase on the line carries the
// marker: an added stray beside a declared coinage is caught by the
// one-marker-per-line count, a moved marker (marker and coinage trading
// places on one line) is not — phrase placement stays review-enforced,
// and domain.md says so.
function lineMarks(line, coinage) {
	return line.includes("(GLOSSARY)") && wordPattern(coinage, false).test(line);
}

function coinageOffenders(lines, coinages) {
	const offenders = [];
	for (const [index, line] of lines.entries()) {
		if (!line.includes("(GLOSSARY)")) continue;
		const markers = line.split("(GLOSSARY)").length - 1;
		if (markers > 1) offenders.push(`line ${index + 1} carries ${markers} markers`);
		if (!coinages.some((coinage) => lineMarks(line, coinage))) {
			offenders.push(`line ${index + 1} carries a marker on no declared coinage`);
		}
	}
	return offenders;
}

test("every ADR's (GLOSSARY) markers match its declared coinages", async () => {
	const offenders = [];
	const files = await adrFiles();
	for (const name of files) {
		const number = name.slice(0, 4);
		const text = await readFile(new URL(`../docs/adr/${name}`, import.meta.url), "utf8");
		if (ADR_COINAGE_EXCEPTIONS.has(number)) {
			if (text.includes("(GLOSSARY)")) offenders.push(`${name}: an excepted ADR carries a marker`);
			continue;
		}
		const coinages = ADR_COINAGES.get(number);
		if (!coinages) {
			offenders.push(`${name}: not in the coinage map and not an argued exception`);
			continue;
		}
		const lines = text.split(/\r?\n/);
		for (const offender of coinageOffenders(lines, coinages)) offenders.push(`${name}: ${offender}`);
		for (const coinage of coinages) {
			const marked = lines.some((line) => lineMarks(line, coinage));
			if (!marked) offenders.push(`${name}: coinage "${coinage}" carries no marker line`);
		}
	}
	for (const number of ADR_COINAGES.keys()) {
		if (!files.some((name) => name.slice(0, 4) === number)) {
			offenders.push(`coinage map names ADR ${number}, which does not exist on disk`);
		}
	}
	assert.deepEqual(offenders, [], `ADR coinage-marker census: ${offenders.join("; ")}`);
});

test("every declared coinage is a live glossary headword", () => {
	const headwords = new Set(glossaryHeadwords(glossary).map((headword) => headword.toLowerCase()));
	const stale = [...ADR_COINAGES.values()]
		.flat()
		.filter((coinage) => !headwords.has(coinage.toLowerCase()));
	assert.deepEqual(
		stale,
		[],
		`coinage map terms that are not glossary headwords: ${stale.join(", ")}`,
	);
});

test("a stray marker names its ADR and line", () => {
	// The green tree never exercises the census's stray branches; this pins
	// the offender shapes against a synthetic ADR, the avoid-term fixture's
	// pattern. The terms are invented for the same reason. Line 3 pins the
	// one-marker-per-line count (the added-stray class); a marker moved
	// between phrases on a one-marker line stays green here by construction
	// — phrase placement is review-enforced, not suite-enforced.
	const offenders = coinageOffenders(
		[
			"nothing marked here",
			"a **stray** term (GLOSSARY) sits here",
			"two markers (GLOSSARY) on one line (GLOSSARY)",
		],
		["real coinage"],
	);
	assert.deepEqual(offenders, [
		"line 2 carries a marker on no declared coinage",
		"line 3 carries 2 markers",
		"line 3 carries a marker on no declared coinage",
	]);
});
