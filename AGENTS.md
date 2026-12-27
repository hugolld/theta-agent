# AGENTS.md

This repo's steering doc is `CLAUDE.md`. Read it in full before working here.

## Product reorientation & freeze notice (C0)

Owner-decided product direction (2026-12-27; see `README.md` for full status):

- **Terminal CLI / TUI frozen as a user-facing product.** Stop product work targeting the pi interactive TUI as the user surface. M8 install channels (Homebrew, deb, AUR, Windows launcher) stay intact as shipped package plumbing, and the `theta` launcher remains a developer and dogfood entry.
- **M9 frozen (`#252`, `#256`, `#257`).** RNA-seq science delivery is paused until the new `hugolld/theta` personal research companion is ready to retest it.
- **`theta-agent` remains active as the MIT science engine.** Skills, fixed scripts, project notebook, safety gates, eval suite, and model routing continue here. The new generic personal research companion desktop app in `hugolld/theta` loads `theta-agent` as a pi package with no npm dependency.
- **Generic-first core; HEBMU separated later.** Do not tailor the core companion to HEBMU; HEBMU-specific defaults and onboarding will be packaged later as a separate connector/package.

*(Note: `CLAUDE.md` is pinned as the `project-context` replay-net surface in `test/eval/surfaces.mjs`, so this C0 notice lives here and in `README.md` until the next scheduled eval recapture.)*

## Standing override rules

- Secrets ride files, never argv.
- Cluster facts (accounts, aliases, node names) never enter public surfaces — PR bodies, fixtures, repo prose.

Do not grow this file — keep detailed steering in `CLAUDE.md`, so the repo keeps one steering doc.
