// One home for the suite's Python-interpreter probe, per the tree-wide
// shared-helper rule: the three connector suites, the notebook recorder
// suite, and the fixed-scripts suite each carried the same probe, the same
// fallback list, and the same skip reason — five copies until spec #220's
// suite half moved them here. The probe is the 3.11+ floor the connector
// scripts and the fixed scripts name in their own `require_python`
// (docs/agents/connector-scripts.md): the first candidate on the versioned
// fallback list that clears it, else null — a suite skips on null with the
// exported reason, so the list the probe tried and the list the reason
// names cannot drift apart.
import { spawnSync } from "node:child_process";

/** The interpreter candidates, in fallback order — what the probe tries and the skip reason names. */
export const PYTHON_CANDIDATES = Object.freeze(["python3", "python3.13", "python3.12", "python3.11"]);

/**
 * The first candidate whose interpreter clears the 3.11 floor, or null
 * when none does — the suites pass `{ skip: skipReason }` on null.
 */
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

/** The skip reason for a suite whose probe found nothing. */
export const PYTHON_SKIP_REASON = `no Python 3.11+ interpreter found (tried ${PYTHON_CANDIDATES.join(", ")})`;

/**
 * The absolute executable behind a probe result (`sys.executable`), or
 * null when there is none. A suite that strips PATH from a child env names
 * the interpreter outright — node resolves a spawned executable against
 * the child env's PATH, so a bare name would not be found there.
 */
export function pythonExecutable(python) {
	if (!python) return null;
	const found = spawnSync(python, ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" });
	return found.status === 0 ? found.stdout.trim() : null;
}
