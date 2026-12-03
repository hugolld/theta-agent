#!/usr/bin/env node
// The pipefail lint (#139): a shell script that pipes must fail when the
// pipe's head fails — `set -o pipefail` — or argue its exception below.
// The #117 re-deploy and the M6 tickets publish both shipped a pipeline
// whose tail's success masked the head's failure; the exit-status rule
// names the disjunction, this check enforces its pipefail arm, and
// SHELL_EXCEPTIONS carries the argued other arm.
import { readdir, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// Argued exceptions (the PROSE_EXCEPTIONS pattern in the glossary tests):
// each names why the unpiped arm of the exit-status rule applies instead.
// Empty since spec #222 retired the gateway tree — the deploy script and
// the probe script were the two entries; an exception argues its place
// here, beside the list that names it.
const SHELL_EXCEPTIONS = new Set();

// The textual approximation: a code line carrying `|` (outside the `||`
// operator) reads as a pipeline, and the pipefail scan below reads those
// same code lines. Comments are excluded as whole lines only: a trailing
// comment still satisfies the pipefail scan (`foo | bar # set -o pipefail
// someday` passes) and a `|` inside one still reads as a pipeline. Stripping
// trailing comments trades that for a worse miss — a `#` inside a string
// (`printf 'a # b' | curl`) would hide a real pipeline — so the shape stays
// a named residual of #139, for review to catch. A pipe or a pipefail `set`
// hidden inside a string is out of reach the same way.
export function pipefailOffenders(sources) {
	const offenders = [];
	for (const [path, text] of sources) {
		if (SHELL_EXCEPTIONS.has(path)) continue;
		const lines = text.split(/\r?\n/);
		const code = lines
			.map((line, index) => [line, index])
			.filter(([line]) => line.trim() !== "" && !line.trim().startsWith("#"));
		const pipelines = code.filter(([line]) => line.replaceAll("||", " ").includes("|"));
		if (pipelines.length === 0) continue;
		if (!code.some(([line]) => /set\s+[^\n]*pipefail/.test(line))) {
			offenders.push(
				`${path}: ${pipelines.length} pipeline line(s) (first at line ${pipelines[0][1] + 1}) with no pipefail`,
			);
		}
	}
	return offenders;
}

// Walked surfaces: every .sh under scripts/ — the walk, not a
// hand list, so a future script cannot join the tree silently unscanned.
// The hook rides its name: extension-less, a fixed git filename.
export async function shellSurfaces() {
	const shUnder = async (dir, prefix) =>
		(await readdir(new URL(dir, import.meta.url)))
			.filter((name) => name.endsWith(".sh"))
			.map((name) => `${prefix}${name}`);
	return [
		...(await shUnder("../scripts/", "scripts/")),
		".githooks/pre-commit",
	];
}

async function main() {
	const surfaces = await shellSurfaces();
	const sources = await Promise.all(
		surfaces.map(async (path) => [path, await readFile(path, "utf8")]),
	);
	const offenders = pipefailOffenders(sources);
	if (offenders.length > 0) {
		for (const offender of offenders) console.error(`lint:sh — ${offender}`);
		process.exit(1);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	await main();
}
