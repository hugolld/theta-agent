// Pins the Homebrew channel's shape (spec #230): the formula installs the
// shipped npm form at the published release, rides brew's Node instead of
// vendoring one, and resolves `pi` from the formula's private prefix for
// the theta process only. The brew-specific legs (style, install, the
// formula's own test block) need a mac with brew; these pins are static so
// both CI legs hold, and the acceptance run's commands and outputs live in
// the strike's PR.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const formula = readFileSync(
	path.join(repoRoot, "packaging/homebrew/Formula/theta.rb"),
	"utf8",
);
const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));

const escapedVersion = pkg.version.replace(/\./g, "\\.");
test("the formula pins the published release the package carries", () => {
	assert.match(
		formula,
		new RegExp(
			`url "https://registry\\.npmjs\\.org/theta-agent/-/theta-agent-${escapedVersion}\\.tgz"\\n` +
				`\\s+sha256 "[0-9a-f]{64}"`,
		),
		"the url names the registry release matching package.json's version, with the sha256 riding directly under it",
	);
});

test("the formula rides brew's node, never a vendored copy", () => {
	assert.ok(formula.includes('depends_on "node"'), "the runtime is brew's node formula");
	assert.doesNotMatch(formula, /resource\s+"node"/, "no vendored node resource");
});

test("the shim resolves pi from the private tree and passes arguments through", () => {
	assert.ok(
		formula.includes(
			'export PATH="#{libexec}/node_modules/.bin:#{Formula["node"].opt_bin}:$PATH"',
		),
		"the private tree's bin comes first on PATH, so theta's own `pi` lookup finds it",
	);
	assert.ok(
		formula.includes(
			'exec "#{Formula["node"].opt_bin}/node" "#{libexec}/node_modules/theta-agent/bin/theta.mjs" "$@"',
		),
		"the shim execs node on the launcher with the caller's arguments",
	);
});

test("the formula's brew test leg checks the launcher usage and the private pi", () => {
	assert.ok(formula.includes('shell_output("#{bin}/theta --help")'));
	assert.ok(formula.includes('assert_path_exists libexec/"node_modules/.bin/pi"'));
});

test("the packaging tree stays out of the shipped npm form", () => {
	assert.ok(
		!pkg.files.some((f) => f === "packaging" || f === "packaging/" || f.startsWith("packaging/")),
		"package.json's files field must not ship the packaging tree",
	);
});
