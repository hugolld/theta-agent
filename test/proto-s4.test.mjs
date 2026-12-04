// TEMPORARY strike measurement for spec #233 (M8 S4) — deleted after reading.
// 1. P1 design rejection evidence: shell:true round-trips argv through cmd.exe,
//    corrupting metacharacters and % expansion. Recorded here, not shipped.
// 2. P0 integration: theta --version launches the real npm-installed pi on
//    windows-latest through the resolved shim entry (probe + spawn proven).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePiEntry } from '../bin/lib/pi-entry.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const isWindows = process.platform === 'win32';
const skipOnPosix = !isWindows;

test('PROTO P1: shell:true corrupts argv (metacharacters, % expansion)', { skip: skipOnPosix }, (t) => {
	const dir = mkdtempSync(join(tmpdir(), 'theta-proto-p1-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const record = join(dir, 'record.json');
	writeFileSync(
		join(dir, 'stub.js'),
		"const { writeFileSync } = require('node:fs');\n" +
			`writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n`,
	);
	writeFileSync(
		join(dir, 'stub.cmd'),
		`@ECHO off\r\ngoto #_undefined_# 2>NUL || title %COMSPEC% & "node"  "%dp0%\\stub.js" %*\r\n`,
	);
	const intended = ['5% agarose', 'a & b', 'plain'];
	const result = spawnSync(join(dir, 'stub.cmd'), intended, {
		shell: true,
		encoding: 'utf8',
		env: { ...process.env },
	});
	console.log('P1 intended argv:', JSON.stringify(intended));
	console.log('P1 spawn status:', result.status, 'stderr:', (result.stderr ?? '').trim());
	let recorded = null;
	try {
		recorded = JSON.parse(readFileSync(record, 'utf8'));
	} catch {
		recorded = null;
	}
	console.log('P1 recorded argv:', JSON.stringify(recorded));
	// The measurement: a shell round-trip loses argv fidelity. Either the stub
	// never ran with the intended bytes, or it ran with different bytes.
	assert.notDeepEqual(recorded, intended);
});

test('PROTO P0: theta --version launches the real npm-installed pi on Windows', { skip: skipOnPosix }, () => {
	const resolution = resolvePiEntry((process.env.PATH ?? '').split(delimiter));
	console.log('P0 shim resolution:', JSON.stringify(resolution));
	const result = spawnSync(process.execPath, [join(root, 'bin', 'theta.mjs'), '--version'], {
		encoding: 'utf8',
		timeout: 60000,
	});
	console.log('P0 theta --version status:', result.status);
	console.log('P0 theta --version stdout:', (result.stdout ?? '').trim());
	console.log('P0 theta --version stderr:', (result.stderr ?? '').trim());
	assert.equal(resolution.status, 'resolved');
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /\d+\.\d+\.\d+/);
});
