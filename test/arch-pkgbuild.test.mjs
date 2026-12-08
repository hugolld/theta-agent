// Pins the AUR channel's shape (spec #231): the PKGBUILD installs the
// published npm release at the version pinned below, rides the distro's
// nodejs at theta-agent's own engines floor, and scopes the private tree
// to the theta process only. The makepkg legs need an Arch host; these
// pins are static so both CI legs hold, and the container acceptance's
// commands and outputs live in the strike's PR.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const pkgbuild = readFileSync(path.join(repoRoot, "packaging/arch/PKGBUILD"), "utf8");
const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const formula = readFileSync(path.join(repoRoot, "packaging/homebrew/Formula/theta.rb"), "utf8");
const shim = readFileSync(path.join(repoRoot, "packaging/deb/theta.sh"), "utf8");

const escapedVersion = pkg.version.replace(/\./g, "\\.");
const archFloor = pkg.engines.node.replace(/^>=/, "").split(".").slice(0, 2).join(".");

test("the PKGBUILD pins the release the package carries", () => {
	assert.match(pkgbuild, new RegExp(`^pkgver=${escapedVersion}$`, "m"));
	assert.match(
		pkgbuild,
		new RegExp(
			`source=\\("\\$pkgname-\\$pkgver\\.tgz::https://registry\\.npmjs\\.org/theta-agent/-/theta-agent-\\$pkgver\\.tgz"\\)`,
			"m",
		),
		"the source is the registry release matching package.json's version",
	);
});

test("the sha256sums match the same tarball the Homebrew formula pins", () => {
	const digest = pkgbuild.match(/^sha256sums=\('([0-9a-f]{64})'\)$/m)?.[1];
	assert.ok(digest, "a 64-hex digest rides the source");
	const formulaDigest = formula.match(/^\s+sha256 "([0-9a-f]{64})"$/m)?.[1];
	assert.ok(formulaDigest, "the formula carries its own digest");
	assert.equal(digest, formulaDigest, "both channels pin the same registry tarball");
});

test("the dependency metadata states the engines floor", () => {
	assert.match(
		pkgbuild,
		new RegExp(`^depends=\\('nodejs>=${archFloor.replace(/\./g, "\\.")}'\\)$`, "m"),
		"the runtime is the distro's nodejs at the package's own engines floor",
	);
	assert.match(pkgbuild, /^makedepends=\('npm'\)$/m, "npm builds the payload");
	assert.match(
		pkgbuild,
		/^optdepends=\('python>=3\.11: the fixed scripts of the compute skills'\)$/m,
		"the compute skills' floor stays optional",
	);
	assert.match(pkgbuild, /^arch=\('any'\)$/m, "the payload is pure JavaScript");
	assert.match(pkgbuild, /^license=\('MIT'\)$/m);
});

test("the shim resolves pi from the private tree and passes arguments through", () => {
	assert.ok(
		pkgbuild.includes('export PATH="/usr/lib/theta-agent/node_modules/.bin:$PATH"'),
		"the private tree's bin comes first on PATH, so theta's own `pi` lookup finds it",
	);
	assert.ok(
		pkgbuild.includes(
			'exec /usr/bin/node /usr/lib/theta-agent/node_modules/theta-agent/bin/theta.mjs "$@"',
		),
		"the shim execs the distro's node on the launcher with the caller's arguments",
	);
	assert.ok(
		pkgbuild.includes('install -d "$pkgdir/usr/bin"') && pkgbuild.includes('chmod 755 "$pkgdir/usr/bin/theta"'),
		"the shim lands executable on PATH",
	);
	assert.ok(shim.includes('exec /usr/bin/node /usr/lib/theta-agent/node_modules/theta-agent/bin/theta.mjs "$@"'),
		"the deb channel's shim carries the same exec line — one launcher contract across the Linux channels",
	);
	assert.ok(
		pkgbuild.includes("--registry=https://registry.npmjs.org"),
		"the peers resolve from the registry the release was published to, whatever the building host's npm config says",
	);
});
