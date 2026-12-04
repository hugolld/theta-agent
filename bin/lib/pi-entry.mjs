// Resolve pi's JS entry from the npm shim on PATH — the Windows launch shape
// (M8 S4, spec #233).
//
// Node >= 22 refuses to spawn a .cmd or .bat without a shell (CVE-2024-27980:
// cmd.exe command injection through a spawnable batch file). A shell would
// re-quote every user argument for cmd.exe, which is lossy: %NAME% expands
// and & | < > split even inside quotes. So instead of spawning pi.cmd, the
// launcher reads the shim's target and spawns node on pi's JS entry directly.
// Array argv, no shell, and spaces, %, and metacharacters all survive.
//
// The parsed template is npm's cmd-shim output (npm's cmd-shim/lib/index.js,
// the `longProg` branch every npm bin with a `node` shebang gets):
//   endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\node_modules\…\cli.js" %*
// i.e. the last line naming `%*` holds the target as the last quoted .js
// segment, relative to the shim's own directory (%dp0%).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';

// One PATH directory's pi.cmd → pi's JS entry, or null when the file is not a
// parseable npm shim (another generator's shim, a truncated file, a target
// that no longer exists).
export function piEntryFromShim(shimPath) {
	let text;
	try {
		text = readFileSync(shimPath, 'utf8');
	} catch {
		return null;
	}
	const launchLine = text
		.split(/\r?\n/)
		.filter((line) => line.includes('%*'))
		.pop();
	if (launchLine === undefined) return null;
	const quoted = [...launchLine.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
	const target = quoted.reverse().find((segment) => segment.toLowerCase().endsWith('.js'));
	if (target === undefined) return null;
	// %dp0% expands to the shim's directory, trailing separator included; the
	// template supplies the separator after it. The template separates with
	// backslashes, which are literal filename bytes off Windows, so normalize to
	// the platform separator before the existence check.
	const joined = target.replace(/%dp0%/gi, dirname(shimPath));
	const entry = sep === '\\' ? joined : joined.replaceAll('\\', '/');
	return existsSync(entry) ? entry : null;
}

// PATH semantics: the first pi.cmd wins. A shim theta cannot parse stops the
// scan — falling through to a later shim would launch a different pi than the
// `pi` command resolves to.
export function resolvePiEntry(pathDirs) {
	for (const dir of pathDirs) {
		if (!dir) continue;
		const shim = join(dir, 'pi.cmd');
		if (!existsSync(shim)) continue;
		const entry = piEntryFromShim(shim);
		if (entry === null) return { status: 'unparseable', shim };
		return { status: 'resolved', shim, entry };
	}
	return { status: 'missing' };
}
