# Handoff — HEBMU-first compute path

**Status:** executed (2026-12-03)  
**Scope of this PR:** decision record and next-step outline only. The
`gateway/` tree was removed at spec #222; its home is
`hugolld/theta-compute` (#218).

## Context

M4 shipped compute as a native MCP server (`gateway/` → package name
`theta-compute`, ADR 0004): FastMCP over streamable HTTP on the login
node, Slurm CLI wrappers, bearer auth, audit JSONL, and a theta-side
gateway skill that calls those tools directly. That path remains valid
for an MCP-bearing deploy, but it is the wrong default for the
**HEBMU-first** audience: researchers who already SSH to the cluster and
submit with Slurm, and who should not need a standing MCP gateway,
port-forward, or bearer token to run jobs through Theta.

## Owner decisions

### 1. Split the MCP gateway into its own repository

Extract `gateway/` (the `theta_compute` Python package and its deploy
docs) out of `theta-agent` into a **new GitHub repository named
`theta-compute`**.

**Naming:** keep the established product name. Today
`gateway/theta_compute` is the MCP Slurm gateway living inside
`theta-agent`. After the split:

| Name | What it is |
| --- | --- |
| **`hugolld/theta-compute`** (new repo) | The former `gateway/` tree: FastMCP Slurm gateway, deploy recipe, offline fixtures that belong with the server |
| **`hugolld/theta-agent`** | The pi package. Stops shipping / depending on that MCP path for the HEBMU-first default |

Do not rename the gateway package inside the new repo in the same
strike as the split unless a later ADR says otherwise — the repo name
and the Python package name stay `theta-compute` / `theta_compute`.

### 2. Stop shipping the compute-MCP path from theta-agent (HEBMU-first)

For the HEBMU-first audience, `theta-agent` must **not** require, document
as primary, or ship as the default compute path:

- a running MCP gateway on the login node
- `pi mcp add` registration + loopback port-forward
- the gateway bearer token as a session credential

Gateway-related skill doctrine, README setup, rig `--gateway` legs, and
eval fixtures that assume MCP remain until a follow-up strike rewires
them; this handoff authorizes that rewiring. It does **not** delete
`gateway/` in this PR.

### 3. Replace with skills + fixed scripts over SSH/Slurm

The HEBMU-first compute surface in `theta-agent` is the **connector
shape**: a skill plus fixed helper scripts (ADR 0002 / connector-script
invariants), not free-form model SSH.

Scripts (not the model) own the SSH and Slurm argv. The model invokes
documented script entry points; it does not open an interactive shell or
compose arbitrary remote commands. Target Slurm CLI surface:

- `sbatch` — submit
- `squeue` — queue / job status
- `sacct` — accounting / completed-job state

(and sibling fixed helpers as needed for stage / fetch / cancel, still
argv-array only, secrets on files never argv — same standing rules as
the rest of the repo).

Consumable by `theta-agent` the same way `theta-lit-search` and
`theta-notebook` are: skill doctrine + scripts under the package (or a
clearly owned skill tree), offline tests at the process boundary,
notebook job-record path preserved where it still applies.

This supersedes ADR 0004's "no wrapper scripts between model and
server" letter **for the HEBMU-first default**. A follow-up ADR must
amend or supersede ADR 0004 and update `CLAUDE.md` / glossary prose in
the same strike that lands the new path.

### 4. MCP stays optional / later; desktop may reuse the same skills

- The split `theta-compute` MCP gateway remains an **optional** later
  path for sites that want server-side audit and capability ceilings.
- Theta Desktop (and any later shell) may surface the **same** skills /
  fixed scripts; do not invent a second compute doctrine for the GUI.
- Re-introducing MCP into the default HEBMU path needs a fresh owner
  decision; this handoff does not schedule it.

## What this PR does / does not do

| Does | Does not |
| --- | --- |
| Record the four decisions above | Delete or move `gateway/` |
| Name the new repo `theta-compute` | Create the new GitHub repo (owner action) |
| Outline follow-up strikes | Land the SSH/Slurm skill scripts |
| Flag ADR 0004 as needing amend/supersede | Edit ADR 0004, `CLAUDE.md`, or the gateway skill in this PR |

## Follow-up strikes (suggested order)

1. **Owner:** create empty public (or private) repo `hugolld/theta-compute`
   (or under the future org). No institutional facts in the README.
2. **Split:** move `gateway/` (+ gateway-only fixtures/docs that have no
   theta-side dependency) into that repo; leave a short pointer in
   `theta-agent` until consumers migrate. Keep conventional commits;
   history rewrite is optional and owner-gated.
3. **ADR:** amend/supersede ADR 0004 for HEBMU-first skills+scripts;
   update glossary / `CLAUDE.md` compute sections in the same strike.
4. **MVP in theta-agent:** skill + fixed scripts for SSH →
   `sbatch` / `squeue` / `sacct` (stage/submit/status/fetch/cancel as
   needed), connector-script invariants, submit-gate story re-bound to
   the script surface (or an equivalent confirm), notebook job-record
   compatibility, offline tests. No free-form SSH from the model.
5. **Retire from theta-agent default:** drop primary MCP setup from the
   package README, demote or remove the MCP gateway skill for the
   HEBMU-first audience, rewire orchestrator / rig / eval legs that
   assumed `--gateway`.
6. **Optional later:** document MCP `theta-compute` as an advanced /
   institutional deploy; Desktop consumes the same skill surface.

## Non-goals (this handoff)

- Free-form model-driven SSH or shell on the cluster
- Putting cluster account names, SSH aliases, or node names in public
  repo prose (those stay in `CLAUDE.local.md`)
- Changing npm publish ownership or pi package peerDependency rules
- Scheduling MCP as the default again without a new owner decision

## References

- ADR 0002 — connectors are skills, not registered tools (script shape)
- ADR 0004 — compute as native MCP (to be amended/superseded for
  HEBMU-first)
- ADR 0006 — server-held submit capability (stays with the MCP repo)
- `hugolld/theta-compute` — the MCP gateway's repository (its README owns
  the deploy surface)
- `skills/theta-compute/SKILL.md` — the MCP gateway doctrine (the skill
  retired at spec #221; the gateway lives at `hugolld/theta-compute`)
- `docs/agents/connector-scripts.md` — invariants the SSH scripts must
  meet
