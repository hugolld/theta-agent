// Tests for bin/theta.mjs — the theta launcher.
// Seams under test (agreed up front): launch, --dev, exit-code propagation,
// help, pi-missing (ENOENT), the pi version guard, the Windows pi.cmd
// resolution (bin/lib/pi-entry.mjs), and the POSIX signal seams.
// pi is stubbed on a controlled PATH: a /bin/sh script on POSIX, and an
// npm-shaped pi.cmd plus a node script on Windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import process from 'node:process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { piEntryFromShim, resolvePiEntry } from '../bin/lib/pi-entry.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const launcher = join(root, 'bin', 'theta.mjs');
const isWindows = process.platform === 'win32';
// Tests that skip on Windows exercise POSIX mechanisms: the exec bit, POSIX
// signal delivery, and the signal-death exit convention.
const skipOnWindows = isWindows;
// The Windows shim refusal is a Windows-mechanism seam.
const skipOnPosix = !isWindows;

// The exact .cmd template npm's cmd-shim emits for a bin whose target has a
// `node` shebang (cmd-shim/lib/index.js, the longProg branch) — CRLF line
// endings included.
function npmShimText(targetRelative) {
	return [
		'@ECHO off',
		'GOTO start',
		':find_dp0',
		'SET dp0=%~dp0',
		'EXIT /b',
		':start',
		'SETLOCAL',
		'CALL :find_dp0',
		'',
		'IF EXIST "%dp0%\\node.exe" (',
		'  SET "_prog=%dp0%\\node.exe"',
		') ELSE (',
		'  SET "_prog=node"',
		'  SET PATHEXT=%PATHEXT:;.JS;=;%',
		')',
		'',
		`endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${targetRelative}" %*`,
	].join('\r\n');
}

function makeStubPiDir(version, exitCode = 0) {
	const dir = mkdtempSync(join(tmpdir(), 'theta-test-bin-'));
	if (isWindows) {
		// npm-shaped: pi.cmd resolves to a JS entry the launcher spawns with node.
		writeFileSync(
			join(dir, 'pi-stub.js'),
			[
				"const { writeFileSync } = require('node:fs');",
				"if (process.argv[2] === '--version') { console.log('" + version + "'); process.exit(0); }",
				"if (process.env.PI_STUB_RECORD) writeFileSync(process.env.PI_STUB_RECORD, process.argv.slice(2).join('\\n') + '\\n');",
				`process.exit(${exitCode});`,
			].join('\n'),
		);
		writeFileSync(join(dir, 'pi.cmd'), npmShimText('pi-stub.js'));
		return dir;
	}
	const script = [
		'#!/bin/sh',
		'if [ "$1" = "--version" ]; then',
		`  echo "${version}"`,
		'  exit 0',
		'fi',
		'printf \'%s\\n\' "$@" > "$PI_STUB_RECORD"',
		`exit ${exitCode}`,
	].join('\n');
	writeFileSync(join(dir, 'pi'), script, { mode: 0o755 });
	chmodSync(join(dir, 'pi'), 0o755);
	return dir;
}

function makeEmptyDir() {
	return mkdtempSync(join(tmpdir(), 'theta-test-empty-'));
}

function runTheta(args, { pathDir, cwd, record, env: extraEnv } = {}) {
	const env = { ...process.env };
	if (pathDir) env.PATH = pathDir;
	if (record) env.PI_STUB_RECORD = record;
	if (extraEnv) Object.assign(env, extraEnv);
	return spawnSync(process.execPath, [launcher, ...args], {
		encoding: 'utf8',
		env,
		cwd,
	});
}

function recordedArgs(record) {
	return readFileSync(record, 'utf8')
		.split('\n')
		.filter((line) => line.length > 0);
}

// Path-like args go through realpath on every platform: macOS resolves
// /var → /private/var in the child's cwd, and a URL-derived root keeps a
// trailing separator that process.cwd() drops on Windows. Comparing through
// one canonical form on both sides absorbs both.
function normalizeArg(arg) {
	if (isAbsolute(arg) && existsSync(arg)) return realpathSync(arg).replace(/[\\/]+$/, '');
	return arg;
}

// Arguments that a shell round-trip would corrupt: spaces, % expansion, and a
// cmd.exe metacharacter. The P0 launch shape must deliver them byte-identical.
const TRICKY_ARGS = ['5% agarose', 'a & b', 'has space'];

test('launch seam: runs pi -e <pkgRoot> and passes remaining args through untouched', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const record = join(binDir, 'record.txt');

	const result = runTheta(['hello.txt', '--flag', 'x', ...TRICKY_ARGS], { pathDir: binDir, record });

	assert.equal(result.status, 0, `stderr: ${result.stderr}`);
	assert.deepEqual(
		recordedArgs(record).map(normalizeArg),
		['-e', root, 'hello.txt', '--flag', 'x', ...TRICKY_ARGS].map(normalizeArg),
	);
});

// A minimal theta-agent checkout fixture for --dev tests.
function makeDevCheckout() {
	const dir = mkdtempSync(join(tmpdir(), 'theta-test-dev-'));
	writeFileSync(
		join(dir, 'package.json'),
		JSON.stringify({ name: 'theta-agent', version: '0.0.2' }, null, '\t'),
	);
	return dir;
}

test('launch seam: --dev from the launcher\'s own checkout uses the cwd as the -e source', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const record = join(binDir, 'record.txt');

	// cwd = repo root (where bin/theta.mjs lives) is the canonical dev path.
	const result = runTheta(['--dev', 'find me a paper'], { pathDir: binDir, record, cwd: root });

	assert.equal(result.status, 0, `stderr: ${result.stderr}`);
	assert.deepEqual(recordedArgs(record).map(normalizeArg), ['-e', root, 'find me a paper'].map(normalizeArg));
});

test('launch seam: --dev in a directory matching $THETA_DEV_ROOT is allowed', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const record = join(binDir, 'record.txt');
	const devCwd = makeDevCheckout();
	t.after(() => rmSync(devCwd, { recursive: true, force: true }));

	const result = runTheta(['--dev', 'find me a paper'], { pathDir: binDir, record, cwd: devCwd, env: { THETA_DEV_ROOT: devCwd } });

	assert.equal(result.status, 0, `stderr: ${result.stderr}`);
	assert.deepEqual(recordedArgs(record).map(normalizeArg), ['-e', devCwd, 'find me a paper'].map(normalizeArg));
});

test('launch seam: exits with the exit code of the spawned pi', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2', 3);
	t.after(() => rmSync(binDir, { recursive: true, force: true }));

	const result = runTheta([], { pathDir: binDir });

	assert.equal(result.status, 3);
});

test('help seam: --help prints usage, exits 0, and never spawns pi', (t) => {
	const emptyDir = makeEmptyDir();
	t.after(() => rmSync(emptyDir, { recursive: true, force: true }));

	for (const flag of ['--help', '-h']) {
		const result = runTheta([flag], { pathDir: emptyDir });
		assert.equal(result.status, 0, `flag ${flag}: ${result.stderr}`);
		assert.match(result.stdout, /theta/i);
		assert.match(result.stdout, /--dev/i);
	}
});

test('ENOENT seam: with no pi on PATH, prints the exact install message and exits 1', (t) => {
	const emptyDir = makeEmptyDir();
	t.after(() => rmSync(emptyDir, { recursive: true, force: true }));

	const result = runTheta(['anything'], { pathDir: emptyDir });

	assert.equal(result.status, 1);
	assert.equal(
		result.stderr.trim(),
		'pi not found. Install it with: npm install -g @earendil-works/pi-coding-agent',
	);
});

test('ENOENT seam: a .cmd on PATH theta cannot parse refuses with the npm-shim message', { skip: skipOnPosix }, (t) => {
	const binDir = makeEmptyDir();
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	// A shim from another generator: exists, but names no %* target.
	writeFileSync(join(binDir, 'pi.cmd'), '@ECHO off\r\nnode "%~dp0\\no-target-here"\r\n');

	const result = runTheta(['anything'], { pathDir: binDir });

	assert.equal(result.status, 1);
	assert.match(result.stderr, /could not resolve pi's JS entry/);
	assert.match(result.stderr, /npm install -g @earendil-works\/pi-coding-agent/);
});

test('ENOENT seam: a non-executable pi on PATH reports the spawn error, not "not found"', { skip: skipOnWindows }, (t) => {
	const binDir = mkdtempSync(join(tmpdir(), 'theta-test-bin-'));
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	// Exists but lacks the exec bit → spawnSync fails with EACCES, not ENOENT.
	writeFileSync(join(binDir, 'pi'), '#!/bin/sh\nexit 0\n', { mode: 0o644 });

	const result = runTheta(['anything'], { pathDir: binDir });

	assert.equal(result.status, 1);
	assert.match(result.stderr, /failed to run pi/i);
	assert.doesNotMatch(result.stderr, /pi not found/);
});

test('version-guard seam: pi below 1.4.0 warns on stderr but still launches', (t) => {
	const binDir = makeStubPiDir('pi 1.3.4');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const record = join(binDir, 'record.txt');

	const result = runTheta(['task'], { pathDir: binDir, record });

	assert.equal(result.status, 0, `stderr: ${result.stderr}`);
	assert.match(result.stderr, /warning/i);
	assert.match(result.stderr, /1\.4\.0/);
	assert.deepEqual(recordedArgs(record).map(normalizeArg), ['-e', root, 'task'].map(normalizeArg));
});

test('version-guard seam: pi at or above 1.4.0 launches with no warning', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const record = join(binDir, 'record.txt');

	const result = runTheta(['task'], { pathDir: binDir, record });

	assert.equal(result.status, 0, `stderr: ${result.stderr}`);
	assert.equal(result.stderr, '');
	assert.deepEqual(recordedArgs(record).map(normalizeArg), ['-e', root, 'task'].map(normalizeArg));
});

test('version-guard seam: a 1.4.0 prerelease (e.g. 1.4.0-rc.1) warns — SemVer places it below 1.4.0', (t) => {
	const binDir = makeStubPiDir('pi 1.4.0-rc.1');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const record = join(binDir, 'record.txt');

	const result = runTheta(['task'], { pathDir: binDir, record });

	assert.equal(result.status, 0, `stderr: ${result.stderr}`);
	assert.match(result.stderr, /warning/i);
	assert.match(result.stderr, /1\.4\.0-rc\.1/);
});

test('management-command seam: pi management commands run without the -e preload', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const record = join(binDir, 'record.txt');

	const result = runTheta(['list'], { pathDir: binDir, record });

	assert.equal(result.status, 0, `stderr: ${result.stderr}`);
	assert.deepEqual(recordedArgs(record), ['list']);
});

test('management-command seam: every documented pi management command is passed through', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));

	for (const command of ['install', 'remove', 'uninstall', 'update', 'list', 'config', 'auth', 'mcp']) {
		const record = join(binDir, `record-${command}.txt`);
		const result = runTheta([command, '--flag', 'x'], { pathDir: binDir, record });
		assert.equal(result.status, 0, `command ${command}: ${result.stderr}`);
		assert.deepEqual(recordedArgs(record), [command, '--flag', 'x']);
	}
});

test('management-command seam: --dev before a management command still drops --dev and passes the command through', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const record = join(binDir, 'record.txt');

	const result = runTheta(['--dev', 'list'], { pathDir: binDir, record });

	assert.equal(result.status, 0, `stderr: ${result.stderr}`);
	assert.deepEqual(recordedArgs(record), ['list']);
});

test('signal seam: pi dying by signal exits 128 + signal number', { skip: skipOnWindows }, (t) => {
	const binDir = mkdtempSync(join(tmpdir(), 'theta-test-bin-'));
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	// A stub pi that kills itself with SIGTERM (signal 15) on launch.
	writeFileSync(
		join(binDir, 'pi'),
		['#!/bin/sh', 'if [ "$1" = "--version" ]; then echo "pi 1.4.2"; exit 0; fi', 'kill -TERM $$'].join('\n'),
		{ mode: 0o755 },
	);
	chmodSync(join(binDir, 'pi'), 0o755);

	const result = runTheta([], { pathDir: binDir });

	assert.equal(result.status, 128 + 15, `stderr: ${result.stderr}`);
});

test('signal seam: SIGSEGV death exits 139 and SIGKILL death exits 137 (platform signal numbers)', { skip: skipOnWindows }, (t) => {
	const cases = [
		['SEGV', 11],
		['KILL', 9],
	];
	for (const [sigName, num] of cases) {
		const binDir = mkdtempSync(join(tmpdir(), 'theta-test-bin-'));
		t.after(() => rmSync(binDir, { recursive: true, force: true }));
		writeFileSync(
			join(binDir, 'pi'),
			[
				'#!/bin/sh',
				'if [ "$1" = "--version" ]; then echo "pi 1.4.2"; exit 0; fi',
				`kill -${sigName} $$`,
			].join('\n'),
			{ mode: 0o755 },
		);
		chmodSync(join(binDir, 'pi'), 0o755);

		const result = runTheta([], { pathDir: binDir });

		assert.equal(result.status, 128 + num, `signal ${sigName}: stderr ${result.stderr}`);
	}
});

test('signal-forwarding seam: SIGTERM aimed at theta is forwarded to pi, which exits 143', { skip: skipOnWindows }, async () => {
	const binDir = mkdtempSync(join(tmpdir(), 'theta-test-bin-'));
	rmSync(binDir, { recursive: true, force: true }); // cleanup handled below via promise
	const readyFlag = join(binDir, 'ready');
	const deathReport = join(binDir, 'death.txt');
	mkdirSync(binDir, { recursive: true });
	// A stub pi that announces readiness, waits, and records how it died.
	// /bin-absolute tools because PATH holds only this stub dir.
	// The trap precedes readiness: a TERM arriving after the ready flag
	// must always be trapped and recorded — the reverse order left a
	// window where the forwarded TERM killed the stub before the trap
	// existed (status 143 still passed; death.txt ENOENT — flaked twice
	// in CI before the order was fixed).
	writeFileSync(
		join(binDir, 'pi'),
		[
			'#!/bin/sh',
			'if [ "$1" = "--version" ]; then echo "pi 1.4.2"; exit 0; fi',
			'trap "echo TERM-handled > \"$DEATH_REPORT\"; exit 143" TERM',
			'/usr/bin/touch "$READY_FLAG"',
			'while [ ! -f "$DEATH_REPORT" ]; do /bin/sleep 0.05; done',
		].join('\n'),
		{ mode: 0o755 },
	);
	chmodSync(join(binDir, 'pi'), 0o755);

	const env = {
		...process.env,
		PATH: binDir,
		READY_FLAG: readyFlag,
		DEATH_REPORT: deathReport,
	};
	const child = spawn(process.execPath, [launcher], { env });
	try {
		// Wait for pi to be up, then signal theta (the parent) specifically.
		await waitFor(() => existsSync(readyFlag), 5000, 'pi readiness');
		child.kill('SIGTERM');
		const { status, signal } = await closeOf(child);
		assert.equal(status, 143, `theta should mirror pi's TERM exit; signal=${signal}`);
		assert.equal(readFileSync(deathReport, 'utf8').trim(), 'TERM-handled');
	} finally {
		if (!child.killed) child.kill('SIGKILL');
		rmSync(binDir, { recursive: true, force: true });
	}
});

function waitFor(predicate, timeoutMs, what) {
	const start = Date.now();
	return new Promise((resolve, reject) => {
		const tick = () => {
			if (predicate()) return resolve();
			if (Date.now() - start > timeoutMs) return reject(new Error(`timeout waiting for ${what}`));
			setTimeout(tick, 25);
		};
		tick();
	});
}

function closeOf(child) {
	return new Promise((resolve) => child.on('close', (status, signal) => resolve({ status, signal })));
}

test('--dev validation seam: --dev in a foreign directory is rejected even when its manifest spoofs the theta-agent name', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const foreignDir = mkdtempSync(join(tmpdir(), 'theta-test-spoof-'));
	t.after(() => rmSync(foreignDir, { recursive: true, force: true }));
	// Spoofed manifest: attacker-controlled content claims to be theta-agent.
	writeFileSync(
		join(foreignDir, 'package.json'),
		JSON.stringify({ name: 'theta-agent', version: '0.0.2', pi: { extensions: './extensions' } }, null, '\t'),
	);

	const result = runTheta(['--dev'], { pathDir: binDir, cwd: foreignDir });

	assert.equal(result.status, 1);
	assert.match(result.stderr, /THETA_DEV_ROOT/);
	// The stub record file is only written when pi actually launches.
	assert.ok(!existsSync(join(binDir, 'record.txt')), 'pi must not be launched for a spoofed --dev cwd');
});

test('--dev validation seam: --dev in an unrelated directory without THETA_DEV_ROOT fails with a clear error', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const emptyDir = makeEmptyDir();
	t.after(() => rmSync(emptyDir, { recursive: true, force: true }));

	const result = runTheta(['--dev'], { pathDir: binDir, cwd: emptyDir });

	assert.equal(result.status, 1);
	assert.match(result.stderr, /THETA_DEV_ROOT/);
});

test('--dev validation seam: THETA_DEV_ROOT pointing elsewhere does not unlock the current directory', (t) => {
	const binDir = makeStubPiDir('pi 1.4.2');
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	const elsewhere = makeDevCheckout();
	t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
	const foreignDir = mkdtempSync(join(tmpdir(), 'theta-test-mismatch-'));
	t.after(() => rmSync(foreignDir, { recursive: true, force: true }));

	// cwd does not match THETA_DEV_ROOT → still rejected.
	const result = runTheta(['--dev'], { pathDir: binDir, cwd: foreignDir, env: { THETA_DEV_ROOT: elsewhere } });

	assert.equal(result.status, 1);
	assert.match(result.stderr, /THETA_DEV_ROOT/);
	assert.ok(!existsSync(join(binDir, 'record.txt')), 'pi must not be launched when cwd mismatches the anchor');
});

test('launch-failure seam: pi disappearing between probe and launch reports the spawn error, not silent exit 1', { skip: skipOnWindows }, (t) => {
	const binDir = mkdtempSync(join(tmpdir(), 'theta-test-bin-'));
	t.after(() => rmSync(binDir, { recursive: true, force: true }));
	// A stub pi that deletes itself after answering the version probe, so the
	// launch spawnSync hits ENOENT even though the probe succeeded.
	// /bin/rm is absolute because PATH contains only this stub dir.
	writeFileSync(
		join(binDir, 'pi'),
		['#!/bin/sh', 'if [ "$1" = "--version" ]; then echo "pi 1.4.2"; /bin/rm -f "$0"; exit 0; fi', 'exit 0'].join('\n'),
		{ mode: 0o755 },
	);
	chmodSync(join(binDir, 'pi'), 0o755);

	const result = runTheta(['task'], { pathDir: binDir });

	assert.equal(result.status, 1);
	assert.match(result.stderr, /pi not found|failed to run pi/);
});

// --- pi.cmd resolution (bin/lib/pi-entry.mjs) -------------------------------
// The parser runs on every platform: the npm template's backslashes normalize
// to the host separator, so these pins hold on the POSIX and Windows legs.

function makeShimFixture(target, shimText = npmShimText(target)) {
	const dir = mkdtempSync(join(tmpdir(), 'theta-test-shim-'));
	writeFileSync(join(dir, 'pi.cmd'), shimText);
	return dir;
}

test('shim resolution: the npm longProg template parses to the JS entry beside the shim', (t) => {
	const dir = makeShimFixture('pi-stub.js');
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	writeFileSync(join(dir, 'pi-stub.js'), '');

	assert.equal(piEntryFromShim(join(dir, 'pi.cmd')), join(dir, 'pi-stub.js'));
});

test('shim resolution: a shim with no %* launch line yields null', (t) => {
	const dir = makeShimFixture('pi-stub.js', '@ECHO off\r\nnode "%~dp0\\pi-stub.js"\r\n');
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	writeFileSync(join(dir, 'pi-stub.js'), '');

	assert.equal(piEntryFromShim(join(dir, 'pi.cmd')), null);
});

test('shim resolution: a target that no longer exists yields null', (t) => {
	const dir = makeShimFixture('gone.js');
	t.after(() => rmSync(dir, { recursive: true, force: true }));

	assert.equal(piEntryFromShim(join(dir, 'pi.cmd')), null);
});

test('shim resolution: a %* target that is not a .js file yields null (cmd-shim\'s no-shebang branch)', (t) => {
	// A native bin's shim names a bare program, not a node entry; theta must
	// refuse it rather than spawn something that is not pi's JS.
	const dir = makeShimFixture('pi.exe');
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	writeFileSync(join(dir, 'pi.exe'), '');

	assert.equal(piEntryFromShim(join(dir, 'pi.cmd')), null);
});

test('shim resolution: the first pi.cmd on PATH wins — an unparseable one stops the scan', (t) => {
	const first = makeShimFixture('x.js', '@ECHO off\r\nrem generator theta does not read\r\n');
	const second = makeShimFixture('pi-stub.js');
	t.after(() => rmSync(first, { recursive: true, force: true }));
	t.after(() => rmSync(second, { recursive: true, force: true }));
	writeFileSync(join(second, 'pi-stub.js'), '');

	const resolution = resolvePiEntry([first, second]);

	assert.equal(resolution.status, 'unparseable');
	assert.equal(resolution.shim, join(first, 'pi.cmd'));
});

test('shim resolution: a PATH directory without pi.cmd is skipped', (t) => {
	const empty = makeEmptyDir();
	const good = makeShimFixture('pi-stub.js');
	t.after(() => rmSync(empty, { recursive: true, force: true }));
	t.after(() => rmSync(good, { recursive: true, force: true }));
	writeFileSync(join(good, 'pi-stub.js'), '');

	const resolution = resolvePiEntry([empty, good]);

	assert.equal(resolution.status, 'resolved');
	assert.equal(resolution.entry, join(good, 'pi-stub.js'));
});

test('shim resolution: no pi.cmd anywhere reports missing', (t) => {
	const empty = makeEmptyDir();
	t.after(() => rmSync(empty, { recursive: true, force: true }));

	assert.deepEqual(resolvePiEntry([empty]), { status: 'missing' });
});
