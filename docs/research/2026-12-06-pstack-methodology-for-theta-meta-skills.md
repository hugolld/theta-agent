Disposition 2026-12-07: Phase B landed B1 (#239) and B2 (#242) and STOPS there. B3-B8 (playbooks, principles) are deferred behind the M7 shell arc (ADR 0011). The plan's autopilot/swarm mechanics are superseded by the house strike workflow.

# pstack methodology vs Theta meta research skills

Date: 2026-12-06

Scope: evaluate Lauren Tan's **pstack** plugin (`poteto-mode`, `poteto-help`, playbooks, principles, workflow skills) against Theta's self-authored meta surface (`theta-research-loop` plus vendored K-Dense method skills), and recommend how to integrate the *orchestration methodology* without breaking ADR 0001's verbatim-vendor rule.

Primary sources (all read 2026-12-06):

- [S1] pstack README — `https://github.com/cursor/plugins/blob/main/pstack/README.md` (local cache under `~/.cursor/plugins/cache/cursor-public/pstack/…/README.md`)
- [S2] `skills/poteto-mode/SKILL.md` (local plugin cache + GitHub mirror)
- [S3] `skills/poteto-help/SKILL.md` + `references/prompting.md`
- [S4] pstack guide index — `docs/guide/README.md` (raw GitHub)
- [S5] playbooks `investigation.md`, `hillclimb.md`; skill `figure-it-out/SKILL.md`; `principle-prove-it-works/SKILL.md`; `show-me-your-work/SKILL.md`; `sharpen/SKILL.md`
- [S6] `skills/theta-research-loop/SKILL.md` (this repo)
- [S7] ADR 0001 — vendor K-Dense skills verbatim; orchestrator is Theta identity
- [S8] Tier-1 method skills sampled: `hypothesis-generation`, `literature-review`, `experimental-design`, `scientific-critical-thinking`, `scientific-brainstorming`
- [S9] GitHub PR #73 on `cursor/plugins` — "Add pstack plugin" (Lauren Tan's working style as a Cursor plugin)

Upstream home: **`https://github.com/cursor/plugins/tree/main/pstack`**. Claude Code consumes a generated copy from `harness/pstack/` in the same repo (`/pstack:poteto-mode` prefix). Cursor installs via `/add-plugin pstack`.

---

## 1. What pstack is (architecture)

pstack is not "a pile of coding tips." It is a **three-layer meta system** that turns an informal goal into a verified engineering run [S1][S2][S4].

| Layer | Role | User-facing entry |
|---|---|---|
| **Dispatcher** | Match task → playbook → todolist; invoke other skills as steps fire | `/poteto-mode` |
| **Navigator** | Diagnose the situation; hand back a ready prompt; **do not** start the work | `/poteto-help` |
| **Method / principle / workflow leaves** | One job each (how/why/arena/swarm/interrogate/…; 24 principle-* one-rules) | Usually invoked by the mode; sometimes typed directly |

Supporting machinery [S1][S2]:

- **22 playbooks** — step lists inside poteto-mode (not slash skills): bug fix, feature, investigation, hillclimb, babysit, shipping, session pickup, multi-phase plan, …
- **Prompt contract** — goal + falsifiable done-check + proof to show; leave out the how and skill lists [S3]
- **Principles** — mid-run steering by name ("apply prove it works"); the reply must cite which principle changed a decision [S2]
- **Delegation** — `poteto-agent` subagents, role→model map from `/setup-pstack`, fresh agents by default, fan-out via arena/swarm/interrogate
- **Audit trail** — `show-me-your-work` TSV decision log for long/unattended runs [S5]
- **Self-improvement** — `/reflect`, `/correct`, `/automate-me`, `/no-prose`, skill-authoring + blinded eval playbooks

`figure-it-out` is the escape hatch when no playbook fits: design an auditable playbook first, then run a hypothesis loop with a decision trail [S5].

---

## 2. What Theta has today (architecture)

Theta's identity for research orchestration is a **single six-stage loop** [S6][S7]:

```
Frame → Search → Hypothesize → Design → Execute → Report
```

The orchestrator (`theta-research-loop`) carries **order + provenance discipline**, not domain methods. Methods live in the vendored K-Dense library (and self-authored connectors: `theta-lit-search`, `theta-notebook`, `hebmu-cluster-slurm`).

Strengths relative to pstack:

- **Scientific method objects** are already sharp (observation ≠ hypothesis ≠ prediction ≠ evidence) in `hypothesis-generation` [S8].
- **Provenance is stronger than pstack's TSV**: dated notebook entries, content-addressed evidence grades, plan objects, plan-review gate between Design and Execute [S6].
- **Safety gates** (ethics, biosafety, dual-use) are first-class in method skills [S8].
- **Domain depth** (lit review, experimental design, stats, GRADE appraisal) dwarfs anything in pstack.

Gaps relative to pstack's *meta* layer:

| pstack capability | Theta today | Gap |
|---|---|---|
| Task → playbook dispatcher (22 shapes) | One fixed 6-stage loop | No research *modes* (lit triage vs systematic review vs design-only vs critique-only vs assay hillclimb) |
| Situation navigator that returns a prompt | None | Scientist must know which skill/stage to invoke |
| Mid-run principle names | Doctrine buried inside long SKILL.md files | No cheap steer ("discriminate, don't confirm") |
| Prompt sharpening before spend | None | Expensive loop runs on shallow questions |
| Competing attempts (arena) / slice fan-out (swarm) / adversarial panel (interrogate) | Not in meta surface | Hypothesis competition and parallel screening are ad hoc |
| Routing table completeness | Design/Report/Frame still "inline" while `experimental-design`, `scientific-writing`, `scientific-brainstorming`, `scientific-critical-thinking` already exist [S6][S8] | Orchestrator under-routes existing library |
| Self-improvement of agent doctrine | Dogfood/eval suite for the package; no scientist-facing reflect/correct | Recurring research mistakes stay prose |

---

## 3. The real lack (diagnosis)

Theta is **method-rich and meta-thin**.

pstack's value is not the content of any one principle. It is the **operating system**:

1. **One front door** that picks a procedure (`poteto-mode`).
2. **A help desk** that refuses to spend tokens until the human sends a sharp prompt (`poteto-help`).
3. **Playbooks as the unit of task shape**, so "babysit this PR" and "hillclimb this metric" are different machines sharing the same principle set.
4. **Leaf skills invoked by steps**, not listed by the user.
5. **Named principles** for mid-flight course correction without rewriting the playbook.

Theta already has (1) in embryonic form as `theta-research-loop`, and (4) partially (Search → lit skills, Hypothesize → hypothesis-generation, Execute → cluster scripts). It lacks (2), a multi-playbook (3), and a principle layer (5). Frame/Design/Report under-routing makes even (4) incomplete.

Hillclimb in pstack is already a scientific loop (hypothesis → one change → measure → keep/revert) [S5]. That is the closest cousin to co-research, and the pattern to steal for assay/metric work — not the PR babysitting playbooks.

---

## 4. What to integrate (and what not to)

### Integrate (methodology)

1. **Grow the orchestrator into a dispatcher**, not a second competing skill. ADR 0001 places Theta identity in `theta-research-loop` [S7]. Expand it toward poteto-mode shape: match a research ask to a **research playbook**, copy steps into a todo list, route leaf skills.
2. **Add `theta-help`** (self-authored): situation analysis → recommended playbook/skill → one ready prompt. Mirror poteto-help's rule: help questions do not start the work [S3].
3. **Research playbooks** (new files under the orchestrator, not new slash skills), for example:
   - full co-researcher loop (today's six stages — keep as default)
   - literature triage / systematic review
   - hypothesis formation only
   - experimental design only (wire `experimental-design`)
   - analysis & inference
   - peer / critical appraisal
   - replication / re-execution
   - assay or compute hillclimb (pstack hillclimb adapted: one change, frozen harness, notebook rows)
   - session pickup from the project notebook
4. **Thin scientific principles** (self-authored `principle-*` or a single `theta-principles` leaf set), for mid-run steer. Candidates mapped from pstack + science doctrine [S5][S8]:
   - evidence before story
   - discriminate, don't confirm
   - preregister before peek
   - prove it on the artifact (notebook/evidence grade, not model self-report)
   - attack the shared premise (when two analyses fail the same gate)
   - encode lessons in structure (gates, recorder checks, not more prose)
5. **Prompt contract** for research: goal, falsifiable success/negative result, proof (notebook entry / job record / citation), constraints ("search first", "no execute yet"). Port poteto-help `prompting.md` shape [S3].
6. **Close routing debt** inside the existing loop before inventing new leaves: Design → `experimental-design` (+ plan object/gate already there); Report → `scientific-writing` / appraisal skills; Frame → `scientific-brainstorming` or critical-thinking when the ask is appraisal-shaped.

### Do not integrate (or adapt carefully)

- Coding playbooks (babysit, shipping, visual parity, opening a PR as a default closer).
- Cursor-only ceremony (Custom Modes, Bugbot, Automations) — Theta runs on **pi**; map to pi prompts/commands instead.
- Replacing `theta-notebook` with a TSV decision log — notebook provenance is the stronger science artifact; optionally *add* a short decision TSV for unattended hillclimbs that later folds into notebook decision entries.
- Editing vendored K-Dense SKILL.md bodies (ADR 0001) — route and wrap; do not fork method text.
- Blindly copying multi-model arena/interrogate before the host (pi) has a clear subagent/model-routing story for research panels. Theta already has `theta:auto` model routing (ADR 0009); fan-out should build on that, not Cursor's Task tool.

---

## 5. Recommended integration plan

Phased so each step is dogfoodable on its own.

### Phase A — Navigator + prompt contract (highest leverage / lowest risk)

Ship self-authored `theta-help`:

- Infer need: start research / pick a mode / fix a stuck loop / set up credentials or packs.
- Hand back one prompt that names the goal and done-check, not a skill list.
- Link the orchestrator / playbook / leaf skill file the answer came from.
- Never start the research run from a help question.

Deliverable shape mirrors poteto-help's "answer + one example prompt + source link" [S3].

### Phase B — Playbooks inside the orchestrator

Refactor `theta-research-loop` SKILL.md toward poteto-mode structure:

- Non-negotiables + routing rules stay short.
- Today's six-stage loop becomes the **default playbook** (`playbooks/co-researcher.md`).
- Add 4–6 high-frequency research playbooks (triage, design-only, hypothesis-only, appraisal, session pickup, hillclimb-assay).
- Match on task shape; copy steps to a todo list; invoke routed skills by name.

Keep version bump of the orchestrator skill in the same strike (CLAUDE.md rule).

### Phase C — Principle layer + mid-run steer

Add a small set of scientific principle skills (or one skill with named sections, if pi slash inventory wants fewer entries). Doctrine: when the scientist says a principle name, the agent reads the leaf and cites how it changed the next step — same contract as poteto-mode Principles [S2].

### Phase D — Fan-out where the host allows

Once pi/session tooling supports reliable parallel workers:

- **Arena-shaped**: N rival hypotheses or analysis plans → merge with explicit discard reasons into the notebook.
- **Swarm-shaped**: partition a screening set or database search.
- **Interrogate-shaped**: adversarial critique panel over a draft claim set (maps onto `scientific-critical-thinking` / `peer-review`).

Until then, keep these as playbook steps that run sequentially with the same contracts.

### Phase E — Self-improvement

After dogfood: `theta-reflect` (session lessons → orchestrator/playbook edits the owner approves) and encode recurring mistakes as gates/recorder checks (pstack `/correct` + `encode-lessons-in-structure`), using the existing eval/dogfood harness as the proof surface.

---

## 6. Mapping cheat sheet

| pstack | Theta analogue (proposed or existing) |
|---|---|
| `/poteto-mode` | Grown `theta-research-loop` (dispatcher + playbooks) |
| `/poteto-help` | New `theta-help` |
| Playbooks | `skills/theta-research-loop/playbooks/*.md` |
| `/sharpen` | Optional later; or fold into theta-help "deepen this question" |
| `/how` `/why` | Science: mechanism walkthrough vs evidence trail (partially in critical-thinking + notebook) |
| `/arena` | Rival hypotheses / designs bakeoff → notebook |
| `/swarm` | Parallel lit screening / multi-database search |
| `/interrogate` | Adversarial claim review via critical-thinking / peer-review |
| Principles | New thin `principle-*` (scientific) |
| `show-me-your-work` | Prefer `theta-notebook`; optional TSV for unattended hillclimbs |
| `figure-it-out` | Escape playbook when no research mode fits |
| `/setup-pstack` | Partial: `.theta/routing.json` + `theta:auto` (ADR 0009); no need to clone setup UX |
| Hillclimb playbook | New `hillclimb-assay` research playbook |

---

## 7. Verdict

pstack's missing piece in Theta is **not more science methods**. The Tier-1 library already owns those. The missing piece is the **meta OS**: a help desk that writes the next prompt, a dispatcher that picks among research *modes*, a principle vocabulary for mid-run steer, and complete routing from every loop stage into the leaves that already exist.

Steal poteto-mode / poteto-help / playbooks / principles. Keep Theta's notebook, gates, and verbatim K-Dense methods. Grow `theta-research-loop` rather than inventing a parallel brand that splits identity.

---

## Open questions (owner)

1. Should `theta-help` ship as a pi prompt template (`/theta-help`) or a skill with `disable-model-invocation` (slash-only), matching poteto-help?
2. Does the first playbook cut include hillclimb-assay, or only triage / design-only / full loop / session pickup?
3. Principles as many tiny skills vs one `theta-principles` skill with named sections (affects slash inventory and citation discipline)?
