import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { test } from "node:test";

// Smoke guard for the pi package manifest (see CLAUDE.md "pi-package rules"):
// if these break, `pi -e <package-root>` loads nothing, silently.
const manifest = JSON.parse(
	await readFile(new URL("../package.json", import.meta.url), "utf8"),
);

test("package.json carries the pi manifest", () => {
	assert.equal(manifest.name, "theta-agent");
	assert.ok(manifest.pi, "missing top-level pi manifest");
	for (const key of ["extensions", "skills", "prompts", "themes"]) {
		// pi's readPiManifest accepts only arrays of strings; a bare string
		// field is silently dropped, so `pi -e <root>` would load nothing.
		assert.ok(
			Array.isArray(manifest.pi[key]) &&
				manifest.pi[key].length > 0 &&
				manifest.pi[key].every((entry) => typeof entry === "string"),
			`pi.${key} must be a non-empty array of strings (got ${JSON.stringify(manifest.pi[key])})`,
		);
	}
});

test("package.json bin exposes the theta launcher", () => {
	// npm strips invalid bin entries at publish time with only a warning in
	// the tarball output — a red test here makes that failure loud instead.
	assert.deepEqual(
		manifest.bin,
		{ theta: "./bin/theta.mjs" },
		"bin must map the theta command to ./bin/theta.mjs (got " +
			JSON.stringify(manifest.bin) +
			")",
	);
	// version must be full SemVer: npm rejects bare "1.2" at publish time
	assert.match(
		manifest.version,
		/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/,
		`version must be full SemVer (got ${JSON.stringify(manifest.version)})`,
	);
});

test("pi manifest targets exist on disk", async () => {
	for (const dir of [manifest.pi.extensions, manifest.pi.skills, manifest.pi.prompts, manifest.pi.themes]) {
		const dirStat = await stat(new URL(`../${dir}`, import.meta.url));
		assert.ok(dirStat.isDirectory(), `${dir} is not a directory`);
	}
});

test("the shipped theme rides the tarball with its pi manifest entry", () => {
	// The theme is the one shipped resource whose only consumer is pi's
	// theme registry: an entry missing from `files` ships no theme and
	// fails nowhere — the session-start switch goes silent. The tarball
	// list is the pin; `npm pack --dry-run` is the manual proof.
	assert.ok(
		manifest.files.includes("themes/"),
		`files must carry themes/ (got ${JSON.stringify(manifest.files)})`,
	);
});

// A pin names a concrete version: the @ suffix must start with a digit, so
// `ruff@latest` — resolved at run time, exactly the drift this test exists
// to stop — reads as unpinned.
const PINNED = /@\d[\w.+-]*$/;

test("npm scripts pin one-off tool runs", () => {
	// uvx/npx resolve a bare tool name at run time, so an unpinned script
	// lints differently on every machine: M3's verify went red on CI's
	// fresh ruff resolve while every local cache still passed (#41 retro).
	// Local bins are lockfile-pinned; these runners are not — the version
	// rides in the script (uvx ruff@0.15.7).
	for (const [name, script] of Object.entries(manifest.scripts)) {
		const tokens = script.split(/\s+/);
		for (let i = 0; i < tokens.length; i += 1) {
			if (tokens[i] !== "uvx" && tokens[i] !== "npx") continue;
			let j = i + 1;
			// flag prefixes belong to the runner, not the tool name
			while (j < tokens.length && tokens[j].startsWith("-")) j += 1;
			const tool = tokens[j] ?? "";
			assert.match(
				tool,
				PINNED,
				`scripts.${name}: '${tokens[i]}' must name the tool version ` +
					`(uvx ruff@0.15.7) — got '${tool || "nothing"}'`,
			);
		}
	}
});

test("the pin pattern rejects run-time resolves", () => {
	assert.ok(PINNED.test("ruff@0.15.7"));
	assert.ok(PINNED.test("@scope/tool@1.2.3-rc.1"));
	assert.ok(!PINNED.test("ruff"));
	assert.ok(!PINNED.test("ruff@latest"));
	assert.ok(!PINNED.test("@scope/tool"));
});

test("the suite bounds every test with a runner timeout", () => {
	// The flag bounds each REGISTERED test: a body that never settles (a
	// never-listening server, a stuck container wait) reds at the bound
	// instead of hanging the suite — verified live. It does NOT bound the
	// load-time hang class (the S3 retro's 36-minute hook hang: a
	// discovered file's main guard read stdin before any test registered,
	// so no bound applied) — that class's defense is the NODE_TEST_CONTEXT
	// guard, doctrine in docs/agents/eval.md.
	assert.match(manifest.scripts.test ?? "", /--test-timeout=\d+/);
});

// The version a bump ships must reach every prose surface that names it;
// README's other, intentional old-version mentions ("0.4.0 predates the M5
// safety gates") are excluded by anchoring each assertion to its surface's
// own wording. The M5 closeout swept all three by hand — this makes the
// next bump's forgotten surface a red test instead of a review find.
test("the version names its three prose surfaces", async () => {
	const surfaces = [
		["README.md", `**Very early development (${manifest.version}).**`],
		["extensions/theta.ts", `* Status: ${manifest.version}.`],
		["CLAUDE.md", `Current state: ${manifest.version} —`],
	];
	for (const [file, phrase] of surfaces) {
		const text = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
		assert.ok(
			text.includes(phrase),
			`${file} does not carry "${phrase}" — a version bump missed this surface`,
		);
	}
});

// pi's real extension discovery over the shipped extensions dir (spec
// #203): every direct .ts under extensions/ loads as an extension module,
// and a module whose default export is not a factory lands in the result's
// errors — an [Extension issues] block in every interactive session. The
// library modules (lib/gate-framework.ts, lib/plan-object.ts) stay out of
// discovery by living under extensions/lib/, a subdirectory with no index
// and no pi manifest, which the discovery skips; this pin reds the day a
// library module strays back to the top level or a shipped extension
// loses its factory, instead of every session naming it an issue. The
// loader is a deep module, resolved through the installed tree the suite
// already tests against, and the agent dir is isolated so the discovery
// reads only this package (the default would sweep ~/.pi/agent too).
test("pi's extension discovery loads every shipped extension and reports no issues", async (t) => {
	const { pathToFileURL, fileURLToPath } = await import("node:url");
	const nodePath = await import("node:path");
	const indexUrl = import.meta.resolve("@earendil-works/pi-coding-agent");
	const loaderUrl = pathToFileURL(
		nodePath.join(
			nodePath.dirname(fileURLToPath(indexUrl)),
			"core",
			"extensions",
			"loader.js",
		),
	);
	const { discoverAndLoadExtensions } = await import(loaderUrl.href);
	const root = fileURLToPath(new URL("../", import.meta.url));
	const { tempDir } = await import("./helpers/temp-dir.mjs");
	const isolatedAgentDir = tempDir(t, "pi-agent-dir-");
	const result = await discoverAndLoadExtensions(
		[nodePath.join(root, "extensions")],
		root,
		isolatedAgentDir,
	);
	assert.deepEqual(
		result.errors.map((error) => `${error.path}: ${error.error}`),
		[],
		"pi's discovery reports extension issues — a module under extensions/ is not a valid extension",
	);
	assert.deepEqual(
		result.extensions
			.map((extension) => nodePath.relative(root, extension.path))
			// the separator shape follows the host's path module; the
			// set of files discovery loads is the pin, not its shape
			.map((relative) => relative.replaceAll("\\", "/"))
			.sort(),
		[
			"extensions/model-routing.ts",
			"extensions/notebook-cards.ts",
			"extensions/notebook-command.ts",
			"extensions/plan-review-gate.ts",
			"extensions/roadmap-command.ts",
			"extensions/script-gate.ts",
			"extensions/skill-pool.ts",
			"extensions/theta.ts",
		],
		"pi's discovery must load exactly the shipped extension files",
	);
});
