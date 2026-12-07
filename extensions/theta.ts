import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Theta — science co-researcher extension for the pi coding agent.
 * Status: 0.8.0. M1 through M6 shipped the theta launcher, the Tier-1
 * research-loop skill library, the theta-lit-search connector, the
 * theta-notebook project notebook, the M5 gate framework — concurrency-
 * safe stacked confirms with the session-dir gate log client-side; the
 * cluster-side gateway and its submit gate retired from this package at
 * spec #221 (home: github.com/hugolld/theta-compute) — and the M6 eval
 * suite: replay net fixtures pinned per model-visible surface class and
 * benchmark tasks graded workspace-as-oracle in the rig. Past M6 the
 * script gate and the plan-review gate joined as the framework's
 * instances, the HEBMU-first fixed-script compute path (#220) became the
 * cluster route (the default at #221), the skill pool landed, M7a
 * shipped the demo surfaces — the notebook entry cards, the /notebook
 * command, the /demo-lit-triage prompt, and the theme — and M8 packaged
 * the shipped npm form: the Homebrew tap, the deb and AUR packaging
 * (packaging/), and Windows support (the CI leg, the launcher's shim
 * resolution, the doctrine pass).
 */

/** The shipped brand theme (themes/theta.json), switched to at session start. */
export const THETA_THEME_NAME = "theta";

/** The branded footer segment — static ASCII bytes, set for the whole session. */
export const THETA_STATUS_LINE = "theta - science co-researcher";

export default function (pi: ExtensionAPI) {
	// The brand surface (demo doctrine B5, docs/agents/demo.md): a
	// persistent footer segment plus the session-start theme switch. Both
	// are additive dressing — no built-in surface is replaced. The switch
	// fires only when the user set no theme preference (a saved choice or
	// a --use-theme override both count — the effective settings carry
	// either) and only where a TUI renders it. It must not mutate
	// settings: setTheme(name) persists the choice into the user's
	// settings, so the switch loads the registered theme by name and
	// applies the instance — render-only, marked "<in-memory>" (an
	// unresolvable name yields undefined and the switch silently skips —
	// branding never announces itself, and the demo's visual capture is
	// the proof the theme resolved).
	pi.on("session_start", (_event, ctx) => {
		if (ctx.hasUI) {
			ctx.ui.setStatus("theta", THETA_STATUS_LINE);
		}
		if (ctx.mode === "tui" && !pi.getSettings().theme) {
			const theme = ctx.ui.getTheme(THETA_THEME_NAME);
			if (theme) ctx.ui.setTheme(theme);
		}
	});

	pi.registerCommand("theta", {
		description: "Show Theta agent status",
		handler: async (_args, ctx) => {
			ctx.ui.notify(
				"Theta — the theta launcher, the Tier-1 research-loop skill library, the theta-lit-search connector, the theta-notebook project notebook, the HEBMU-first cluster compute path (hebmu-cluster-slurm) behind the script gate, the plan-review gate on the research loop’s Design–Execute stop, and the eval suite — replay net plus benchmark layer",
				"info",
			);
		},
	});
}
