// Pins the deb channel's shape (spec #231): the control pins the release
// the package carries, the dependency metadata states theta-agent's own
// engines floor, and the build script wraps the published registry release
// in the private prefix with the shim on PATH. The deb-specific legs
// (dpkg-deb, the install, the launcher chain) need a Debian-oid host;
// these pins are static so both CI legs hold, and the container
// acceptance's commands and outputs live in the strike's PR.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const control = readFileSync(path.join(repoRoot, "packaging/deb/control"), "utf8");
const buildScript = readFileSync(path.join(repoRoot, "packaging/deb/build.sh"), "utf8");
const shim = readFileSync(path.join(repoRoot, "packaging/deb/theta.sh"), "utf8");
const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));

const escapedVersion = pkg.version.replace(/\./g, "\\.");
// The deb states the engines floor as major.minor (>= 22.19 for ">=22.19.0").
const debFloor = pkg.engines.node.replace(/^>=/, "").split(".").slice(0, 2).join(".");
const escapedFloor = debFloor.replace(/\./g, "\\.");

test("the control pins the release the package carries", () => {
	assert.match(control, new RegExp(`^Package: theta-agent$`, "m"));
	assert.match(
		control,
		new RegExp(`^Version: ${escapedVersion}$`, "m"),
		"control's Version matches package.json's version — a release sweep edits them together",
	);
	assert.match(control, /^Architecture: all$/m, "the payload is pure JavaScript");
});

test("the dependency metadata states the engines floor, never a vendored node", () => {
	assert.match(
		control,
		new RegExp(`^Depends: nodejs \\(>= ${escapedFloor}\\)$`, "m"),
		"Depends carries the distro's nodejs at the package's own engines floor",
	);
	assert.match(
		control,
		/^Recommends: python3 \(>= 3\.11\)$/m,
		"the compute skills' fixed scripts ride an optional python3 at their 3.11 floor",
	);
});

test("the build script wraps the published registry release in the private prefix", () => {
	assert.ok(
		buildScript.includes('npm pack "theta-agent@$VERSION"'),
		"the payload is the registry release at the control's version, not a local tree",
	);
	assert.ok(
		buildScript.includes("--registry=https://registry.npmjs.org"),
		"the channel's inputs come from the registry the release was published to",
	);
	assert.ok(
		buildScript.includes("dpkg-deb --build --root-owner-group"),
		"the unprivileged staging still lands root-owned entries",
	);
	assert.doesNotMatch(
		buildScript,
		/nodesource/i,
		"the script fetches no node runtime — the distro's nodejs is the declared dependency",
	);
	assert.ok(
		buildScript.includes("install -m 755 theta.sh") && buildScript.includes("/usr/bin/theta"),
		"the checked-in shim installs to /usr/bin/theta",
	);
});

test("the shim resolves pi from the private tree and passes arguments through", () => {
	assert.ok(
		shim.includes('export PATH="/usr/lib/theta-agent/node_modules/.bin:$PATH"'),
		"the private tree's bin comes first on PATH, so theta's own `pi` lookup finds it",
	);
	assert.ok(
		shim.includes(
			'exec /usr/bin/node /usr/lib/theta-agent/node_modules/theta-agent/bin/theta.mjs "$@"',
		),
		"the shim execs the distro's node on the launcher with the caller's arguments",
	);
});
