// One home for the suite's Python-interpreter probe: the first candidate on
// the versioned fallback list that clears the 3.11+ floor the connector
// scripts and the fixed scripts name in their own `require_python`
// (docs/agents/connector-scripts.md) — else null, with the exported skip
// reason, so the list the probe tried and the list the reason names cannot
// drift apart.
import { spawnSync } from "node:child_process";

/** The interpreter candidates, in fallback order — what the probe tries and the skip reason names. */
export const PYTHON_CANDIDATES = Object.freeze(["python3", "python3.13", "python3.12", "python3.11"]);

export function findPython() {
	for (const candidate of PYTHON_CANDIDATES) {
		const probe = spawnSync(candidate, [
			"-c",
			"import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)",
		]);
		if (probe.status === 0) return candidate;
	}
	return null;
}

export const PYTHON_SKIP_REASON = `no Python 3.11+ interpreter found (tried ${PYTHON_CANDIDATES.join(", ")})`;

/**
 * The absolute executable behind a probe result (`sys.executable`). A suite
 * that strips PATH from a child env names the interpreter outright — node
 * resolves a spawned executable against the child env's PATH, so a bare
 * name would not be found there.
 */
export function pythonExecutable(python) {
	if (!python) return null;
	const found = spawnSync(python, ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" });
	return found.status === 0 ? found.stdout.trim() : null;
}
