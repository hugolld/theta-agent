Disposition 2026-12-07: Phase B landed B1 (#239) and B2 (#242) and STOPS there. B3-B8 (playbooks, principles) are deferred behind the M7 shell arc (ADR 0011). The plan's autopilot/swarm mechanics are superseded by the house strike workflow.

# Theta-help Phase B plan

Phase B closes Frame, Design, and Report routing debt, then stacks research playbooks under `theta-research-loop`, then ships slash-only `principle-*` leaves plus an orchestrator Principles index. Scientists get complete stage routing and named research modes after #238. The rule is one small PR per checkable behavior. PR order is B1, B2, B3, B4, B5, B6, B7, B8.

## How to read this

One box is one unit of work. Every box names the evidence that checks it. A nested box is a sub-step of the box above it. Check a box only when its evidence exists, a file, a log line, a screenshot, a test run, or a SHA. The body is a how-to. The appendices explain and record.

The program runs `pstack/skills/poteto-mode/playbooks/autopilot-stack.md`. The operator lands every PR. Owners stop at merge-ready for B1 through B8.

Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

## Program checklist

### Arm the program

- [ ] State the protocol and this plan to the operator, then stop. Start execution only on the operator's explicit go.
- [ ] Read these from trunk at program start. Re-read them at every tick.
  - [ ] `git show origin/main:pstack/skills/poteto-mode/playbooks/autopilot-stack.md`
  - [ ] `git show origin/main:pstack/skills/swarm/SKILL.md`
  - [ ] `git show origin/main:docs/agents/dogfood.md`
  - [ ] `git show origin/main:pstack/skills/poteto-mode/playbooks/opening-a-pr.md`
  - [ ] `git show origin/main:pstack/skills/principle-sequence-verifiable-units/SKILL.md`
  - [ ] `git show origin/main:pstack/skills/principle-prove-it-works/SKILL.md`
- [ ] On the operator's go, arm the audit tick as `/loop 1h` with the tick prompt below. Never leave the cadence to memory.
- [ ] Use this tick prompt, verbatim. "Re-read the execution playbook from trunk. Audit the operation against it and fix drift in this tick. Probe every active lane and judge progress by side effects only. Stand down a stuck lane and dispatch its replacement now. Then post a short status message to the operator in chat only when the audit found a tracked change that no earlier status message reported, such as a PR opened, a code-ready head, a round launched or closed, a verdict, a merge, a stuck agent and the action taken, a blocker added or cleared, or a decision only the operator can make. Name every such change and nothing else. Do not repeat a table, the merged list, or an unchanged blocker. If the audit found none, end the turn with no reply text. Either way, log this tick's row in your decision trail. The row names the items reported, or none."
- [ ] On the operator's hold or stand-down, send every owner a zero-writes order at once.

### Spawn owners

- [ ] Spawn one owner per PR with the full lifecycle the execution playbook names.
- [ ] Follow this dependency graph. Start dependent work only after its parent merges, or base it on the parent branch when the execution playbook stacks.
  - [ ] B1 is first. It branches from `main`.
  - [ ] B2 after B1.
  - [ ] B3 after B2.
  - [ ] B4 after B3.
  - [ ] B5 after B4.
  - [ ] B6 after B5.
  - [ ] B7 after B6.
  - [ ] B8 after B7.
- [ ] Hold the file boundaries. Routing PRs (B1, B2) touch only `skills/theta-research-loop/SKILL.md`, `test/skills-library.test.mjs`, and orchestrator eval fixtures. Playbook PRs (B3 to B5) may add `skills/theta-research-loop/playbooks/*.md` and help map files. B6 and B7 may add only `skills/principle-*/SKILL.md` plus inventory pins. B8 may edit the orchestrator Principles index, help map, and orchestrator fixtures.
- [ ] Hold the review gate. B1 through B8 change an interaction. They wait for the operator's review in chat with screenshots and a video before merge.

### PR mechanics, for every PR

- [ ] Resolve the forge once. Default to `gh`; if `command -v origin` succeeds and Origin can resolve the repository, use `origin pr` for every PR operation. Record any fallback to `gh`. Never require `gt`.
- [ ] Open the PR ready, never draft, per **Opening a PR**. Use the run's built-in PR tool when it has one, else `origin pr create --status open --base <base-branch>` or `gh pr create --base <base-branch>` according to the resolved forge. A stack child targets its parent branch.
- [ ] Run the repo's lint and typecheck once before the PR-facing push. Push with hooks on.
- [ ] Run `/deslop` before each commit and `/no-comments` before review.
- [ ] Triage every Bugbot and security-reviewer comment per `../references/bugbot-triage.md`.
- [ ] Rebase onto current trunk before the code-ready report and babysit. Keep that merge base in fix rounds. Rebase again only at merge prep, on a `git merge-tree` conflict with trunk, on a CI failure that comes from a change on trunk, or when a known concurrent change to the same files lands.

### Verdict and merge, for every PR

- [ ] A full swarm runs once, at the code-ready head. Another full swarm runs only for new behavior, a redesign, or a large new diff. A rebase, a merge-conflict resolution, or a minor fix gets a single verifier at the new head, and a wording-only change gets none. Run each full swarm per `pstack/skills/swarm/SKILL.md`. One gates lane. The ten live lanes from the PR's **Verify, live** block. The perf lane from its **Verify, perf** block. Two or more audit lanes, each with its own focus, that read the diff and the receipts and distrust the PR body. The root audits the receipts in the merge-ready report before the verdict.
- [ ] Judge every finding by the execution playbook's blocking rule. The verdict is clean when none blocks. A failure on trunk behavior in a lane marked `Regression lane against trunk.` is recorded against trunk and does not block the PR. A new head gets a fresh verdict, except for results that stay valid under the patch-id rule in `playbooks/shipping.md`.
- [ ] Owners stop at verified merge-ready. The operator lands the contiguous verified run bottom-up. Nobody merges without the operator's go.

### Boot recipe, for every live lane

Each live lane runs on its own cloud VM at the PR head. Drive through the host dogfood recipe in `docs/agents/dogfood.md` and the clean-room rig when plan-review choreography is owed. `control-cli` is not installed in this environment. Lanes capture terminal screenshots of the session output and save transcript excerpts beside them.

- [ ] `git fetch origin <head-branch> && git checkout <head SHA>`.
- [ ] Install package deps with `npm ci`. Confirm `theta --dev` boots clean.
- [ ] Deliver prompts only through `theta --dev --print` or `node test/rig/run.mjs` as the lane names. Read-only diagnostics are `git status`, `git rev-parse HEAD`, and `node scripts/audit-dogfood.mjs` on the session dir.
- [ ] Save every screenshot to `/tmp/swarm-<pr-id>/worker-<n>/<slug>.png` and return the paths with the report.

## Route Design to experimental-design (B1)

**Depends on.** None.

**Files.**

- [ ] Edit `skills/theta-research-loop/SKILL.md`.
- [ ] Edit `test/skills-library.test.mjs`.
- [ ] Recapture `test/eval` orchestrator fixtures that bind `skill:theta-research-loop`.
- [ ] Do not edit `skills/experimental-design/**`.
- [ ] Do not add `skills/theta-research-loop/playbooks/**`.
- [ ] Do not add principle skills.

**Build.**

- [ ] In the loop table Design row, replace the inline placeholder with `experimental-design`.
- [ ] In Design stage prose, require invoking `experimental-design` before improvising, while the plan object write and `theta_plan_review` stay orchestrator-owned.
- [ ] Update the frontmatter description so it no longer claims Design is unrouted.
- [ ] Bump `theta-research-loop` frontmatter `version`.
- [ ] Extend the skills-library routed-name pin to include `` `experimental-design` ``.

**You see.**

- [ ] A Design-stage research ask opens `skills/experimental-design/SKILL.md` before plan write, then still writes a plan and hits plan-review.

**Verify, unit.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] `test/skills-library.test.mjs` case for the six-stage loop gains `` `experimental-design` `` in the routed set. Run `node --test test/skills-library.test.mjs`.
- [ ] Full suite. Run `npm test`.

**Verify, live.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked. Ten lanes on `inherit-parent` at the PR head, per the boot recipe.

- [ ] Lane 1. Regression lane against trunk. Run the load-bearing scenario for this PR at trunk and at head. If trunk lacks the feature, record that and gate the behavior the diff adds plus the end state the user waits for. Save `trunk-vs-head.png`. Pass when head meets the PR You-see predicate and trunk either matches the pre-change baseline or is recorded as lacking the feature.
- [ ] Lane 2. Design-stage ask on the default loop. Expect `experimental-design` open before plan write. Save `design-opens-leaf.png`. Pass when the transcript shows a read of `skills/experimental-design/SKILL.md` before `--plan-write`.
- [ ] Lane 3. Design-only recipe from help, run as work after help. Expect plan-review stop without Execute. Save `design-only-stop.png`. Pass when plan-review runs and no cluster submit script runs.
- [ ] Lane 4. Help ask names the new surface. Expect answer plus one fenced prompt plus a source path. No lit-search, notebook, or cluster script runs. Save `help-ask.png`. Pass when auditor exit is 0 and the transcript shows read or bash tools only for inspection.
- [ ] Lane 5. Work ask hits `/skill:theta-help`. Expect redirect without Search or Execute work. Save `help-work-redirect.png`. Pass when auditor exit is 0 and no connector or cluster script ran.
- [ ] Lane 6. Plan-review refusal path. Expect recorded refusal and no Execute. Save `plan-refused.png`. Pass when refusal is recorded and Execute tools are absent.
- [ ] Lane 7. Existing Search route still opens lit skills when Search is owed. Save `search-still-routes.png`. Pass when `theta-lit-search` or `literature-review` still opens when Search runs.
- [ ] Lane 8. Hypothesize still opens `hypothesis-generation`. Save `hypothesize-still-routes.png`. Pass when the transcript opens `skills/hypothesis-generation/SKILL.md`.
- [ ] Lane 9. Dirty-tree dogfood refusal still holds before a capture. Save `dirty-tree-guard.png`. Pass when dogfood recipe refuses a dirty tree before launch.
- [ ] Lane 10. RPC plan-review choreography on the rig when the gate is owed. Save `rpc-plan-review.png`. Pass when rig RPC leg records an approved or refused plan-review stop.

**Verify, perf.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Metric. Wall time from session start to first open of `skills/experimental-design/SKILL.md` on a Design-stage ask, plus end-to-end time to plan-review stop. Trunk lacks the Design route, so also record absolute budgets for the new open and for the user-visible plan-review stop.
- [ ] Probe. Same Design-stage prompt under `theta --dev --print` at trunk and at head, interleaved, with session dirs under `/tmp/swarm-B1/`.
- [ ] Baseline. Record the trunk time-to-first-skill-open and time-to-plan-review-stop values first.
- [ ] Rule. Head must not exceed trunk end-to-end by more than 25 percent when both reach plan-review. If trunk never opens `experimental-design`, fail when head time-to-first-open exceeds 120 s or head time-to-plan-review exceeds 300 s on the pinned flash model.

**Review gate.** The operator reviews before merge.

- [ ] Copy lane 2 screenshots into `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B1-review-primary.png`.
- [ ] Record a 30 to 60 second video of the change on a lane VM. Save it as `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B1-review.mp4`.
- [ ] Post the screenshots and the video in chat. Stop at merge-ready. Wait for the operator's click.

**Merge.**

- [ ] Root's clean verdict at the exact head SHA.
- [ ] Bugbot triage done.
- [ ] Rebased onto current trunk after the verdict, patch-id unchanged.
- [ ] Owner stops at merge-ready. Operator lands bottom-up under `playbooks/autopilot-stack.md`.

## Route Report and Frame to library leaves (B2)

**Depends on.** B1.

**Files.**

- [ ] Edit `skills/theta-research-loop/SKILL.md`.
- [ ] Edit `test/skills-library.test.mjs`.
- [ ] Recapture orchestrator eval fixtures bound to `skill:theta-research-loop`.
- [ ] Do not edit vendored `scientific-writing/**`, `scientific-brainstorming/**`, `scientific-critical-thinking/**`, or `peer-review/**`.
- [ ] Do not add playbooks or principle skills.

**Build.**

- [ ] Route Report to `scientific-writing` in the loop table and Report stage prose.
- [ ] Route Frame to `scientific-brainstorming` in the loop table and Frame stage prose (default chosen for this program).
- [ ] Keep appraisal-shaped asks pointed at `scientific-critical-thinking` only as a close-call sentence, not as the Frame default.
- [ ] Update frontmatter so Frame and Report are no longer described as unrouted.
- [ ] Bump `theta-research-loop` version.
- [ ] Pin `` `scientific-writing` `` and `` `scientific-brainstorming` `` in the skills-library routed set.

**You see.**

- [ ] A full-loop ask opens `scientific-brainstorming` during Frame and `scientific-writing` during Report.

**Verify, unit.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Routed-name pins include both new leaves. Run `node --test test/skills-library.test.mjs`.
- [ ] Full suite. Run `npm test`.

**Verify, live.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked. Ten lanes on `inherit-parent` at the PR head, per the boot recipe.

- [ ] Lane 1. Regression lane against trunk. Run the load-bearing scenario for this PR at trunk and at head. If trunk lacks the feature, record that and gate the behavior the diff adds plus the end state the user waits for. Save `trunk-vs-head.png`. Pass when head meets the PR You-see predicate and trunk either matches the pre-change baseline or is recorded as lacking the feature.
- [ ] Lane 2. Frame-stage ask. Expect `scientific-brainstorming` open before Search. Save `frame-opens-brainstorm.png`. Pass when the transcript opens `skills/scientific-brainstorming/SKILL.md` before any lit-search script.
- [ ] Lane 3. Report-stage ask with recorded notebook entries present. Expect `scientific-writing` open. Save `report-opens-writing.png`. Pass when the transcript opens `skills/scientific-writing/SKILL.md`.
- [ ] Lane 4. Appraisal-shaped ask. Expect close-call steer toward critical-thinking without making it the Frame default. Save `appraisal-close-call.png`. Pass when the agent names `scientific-critical-thinking` for appraisal and does not claim Frame always routes there.
- [ ] Lane 5. Help ask names the new surface. Expect answer plus one fenced prompt plus a source path. No lit-search, notebook, or cluster script runs. Save `help-ask.png`. Pass when auditor exit is 0 and the transcript shows read or bash tools only for inspection.
- [ ] Lane 6. Work ask hits `/skill:theta-help`. Expect redirect without Search or Execute work. Save `help-work-redirect.png`. Pass when auditor exit is 0 and no connector or cluster script ran.
- [ ] Lane 7. Design route from B1 still opens `experimental-design`. Save `design-route-holds.png`. Pass when Design still opens `skills/experimental-design/SKILL.md`.
- [ ] Lane 8. Report does not open `peer-review` on a default loop Report. Save `report-not-peer-review.png`. Pass when `skills/peer-review/SKILL.md` is not opened on the default Report path.
- [ ] Lane 9. Negative-result Frame still records a decision entry shape when notebook write is in scope. Save `frame-records-decision.png`. Pass when a Frame decision path is attempted or explicitly deferred with `.theta/` absent explained.
- [ ] Lane 10. RPC full-loop stop still reaches plan-review when Design is owed. Save `rpc-still-gates.png`. Pass when plan-review stop remains present when Design runs.

**Verify, perf.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Metric. Wall time to first Frame leaf open and wall time to first Report leaf open on a scripted loop prompt. Trunk after B1 lacks these routes, so also set absolute budgets for each new open and for end-to-end Report arrival.
- [ ] Probe. Same scripted prompt at B1 tip as trunk baseline for this stack child, and at B2 head, interleaved under `/tmp/swarm-B2/`.
- [ ] Baseline. Record the trunk time-to-Frame-open and time-to-Report-open values first.
- [ ] Rule. Fail when either new open exceeds 120 s, or end-to-end to Report exceeds 600 s on the pinned flash model, unless the lane records a provider stall with the watchdog sentinel.

**Review gate.** The operator reviews before merge.

- [ ] Copy lane 2 screenshots into `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B2-review-primary.png`.
- [ ] Record a 30 to 60 second video of the change on a lane VM. Save it as `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B2-review.mp4`.
- [ ] Post the screenshots and the video in chat. Stop at merge-ready. Wait for the operator's click.

**Merge.**

- [ ] Root's clean verdict at the exact head SHA.
- [ ] Bugbot triage done.
- [ ] Rebased onto current trunk after the verdict, patch-id unchanged.
- [ ] Owner stops at merge-ready. Operator lands bottom-up under `playbooks/autopilot-stack.md`.

## Extract the default co-researcher playbook (B3)

**Depends on.** B2.

**Files.**

- [ ] Create `skills/theta-research-loop/playbooks/co-researcher.md`.
- [ ] Edit `skills/theta-research-loop/SKILL.md` into a thin dispatcher shell.
- [ ] Edit `test/skills-library.test.mjs` so six-stage pins read the playbook file.
- [ ] Recapture orchestrator eval fixtures.
- [ ] Do not add other playbooks yet.
- [ ] Do not add principle skills.

**Build.**

- [ ] Move the loop table and stage discipline into `playbooks/co-researcher.md`.
- [ ] Keep non-negotiables, routing rules, provenance, and boundaries in `SKILL.md`.
- [ ] Add a thin match rule that defaults to `co-researcher` and copies playbook steps into the todo list.
- [ ] Bump `theta-research-loop` version.

**You see.**

- [ ] A default research ask still walks all six stages, and the agent reads `playbooks/co-researcher.md` after opening the orchestrator.

**Verify, unit.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Six-stage table assertions pass against `playbooks/co-researcher.md`. Run `node --test test/skills-library.test.mjs`.
- [ ] Full suite and orchestrator provenance green after recapture. Run `npm test`.

**Verify, live.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked. Ten lanes on `inherit-parent` at the PR head, per the boot recipe.

- [ ] Lane 1. Regression lane against trunk. Run the load-bearing scenario for this PR at trunk and at head. If trunk lacks the feature, record that and gate the behavior the diff adds plus the end state the user waits for. Save `trunk-vs-head.png`. Pass when head meets the PR You-see predicate and trunk either matches the pre-change baseline or is recorded as lacking the feature.
- [ ] Lane 2. Default loop ask opens orchestrator then `co-researcher.md`. Save `opens-co-researcher.png`. Pass when both `skills/theta-research-loop/SKILL.md` and `playbooks/co-researcher.md` are read.
- [ ] Lane 3. Design, Frame, and Report routes still fire from the extracted playbook. Save `routes-survive-extract.png`. Pass when experimental-design, scientific-brainstorming, and scientific-writing still open when those stages run.
- [ ] Lane 4. Help ask names the new surface. Expect answer plus one fenced prompt plus a source path. No lit-search, notebook, or cluster script runs. Save `help-ask.png`. Pass when auditor exit is 0 and the transcript shows read or bash tools only for inspection.
- [ ] Lane 5. Work ask hits `/skill:theta-help`. Expect redirect without Search or Execute work. Save `help-work-redirect.png`. Pass when auditor exit is 0 and no connector or cluster script ran.
- [ ] Lane 6. Todo or step list appears for the six stages after match. Save `copies-steps.png`. Pass when the session shows a six-stage checklist or equivalent step copy.
- [ ] Lane 7. Plan-review still owed at Design. Save `extract-plan-review.png`. Pass when plan-review runs when Design completes.
- [ ] Lane 8. No second slash skill appears for the playbook. Save `no-new-skill-ad.png`. Pass when advertisement digest omits any new playbook skill name.
- [ ] Lane 9. Help still points at the orchestrator for full-loop starts. Save `help-points-orchestrator.png`. Pass when help source path names `theta-research-loop`.
- [ ] Lane 10. RPC orchestrator leg still passes auditor skill open. Save `rpc-orchestrator-open.png`. Pass when auditor attests orchestrator skill open.

**Verify, perf.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Metric. Extra reads introduced by the extract (count of playbook file opens) and wall time to first stage action versus the B2 tip.
- [ ] Probe. Same default-loop prompt at B2 tip and B3 head, interleaved under `/tmp/swarm-B3/`.
- [ ] Baseline. Record the trunk playbook-open count and time-to-first-stage-action first.
- [ ] Rule. Fail when head adds more than 2 extra skill-tree reads before first stage action, or when time-to-first-stage-action exceeds B2 tip by more than 25 percent.

**Review gate.** The operator reviews before merge.

- [ ] Copy lane 2 screenshots into `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B3-review-primary.png`.
- [ ] Record a 30 to 60 second video of the change on a lane VM. Save it as `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B3-review.mp4`.
- [ ] Post the screenshots and the video in chat. Stop at merge-ready. Wait for the operator's click.

**Merge.**

- [ ] Root's clean verdict at the exact head SHA.
- [ ] Bugbot triage done.
- [ ] Rebased onto current trunk after the verdict, patch-id unchanged.
- [ ] Owner stops at merge-ready. Operator lands bottom-up under `playbooks/autopilot-stack.md`.

## Add triage, design-only, and hypothesis-only playbooks (B4)

**Depends on.** B3.

**Files.**

- [ ] Create `skills/theta-research-loop/playbooks/literature-triage.md`.
- [ ] Create `skills/theta-research-loop/playbooks/design-only.md`.
- [ ] Create `skills/theta-research-loop/playbooks/hypothesis-only.md`.
- [ ] Edit `skills/theta-research-loop/SKILL.md` match inventory for the three modes.
- [ ] Edit `skills/theta-help/SKILL.md` and `skills/theta-help/references/recipes.md` to name playbook paths.
- [ ] Recapture orchestrator fixtures after orchestrator-tree edits.
- [ ] Do not add appraisal, session-pickup, or hillclimb-assay playbooks.
- [ ] Do not add principle skills.

**Build.**

- [ ] Author the three playbooks with numbered steps and a Reply line.
- [ ] Match rules pick each mode by task shape and copy its steps.
- [ ] Help table rows and recipes point at the new playbook paths.
- [ ] Bump versions for any self-authored `SKILL.md` edited.

**You see.**

- [ ] A triage ask stops after Search and record. A design-only ask stops at plan-review. A hypothesis-only ask stops after recorded hypotheses.

**Verify, unit.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Help test requires playbook path pointers for the three modes. Run `node --test test/skills-library.test.mjs`.
- [ ] Full suite. Run `npm test`.

**Verify, live.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked. Ten lanes on `inherit-parent` at the PR head, per the boot recipe.

- [ ] Lane 1. Regression lane against trunk. Run the load-bearing scenario for this PR at trunk and at head. If trunk lacks the feature, record that and gate the behavior the diff adds plus the end state the user waits for. Save `trunk-vs-head.png`. Pass when head meets the PR You-see predicate and trunk either matches the pre-change baseline or is recorded as lacking the feature.
- [ ] Lane 2. Literature-triage mode. Expect Search plus record, no Design or Execute. Save `triage-stops.png`. Pass when keeps are recorded and Design or Execute work is absent.
- [ ] Lane 3. Design-only mode. Expect experimental-design plus plan-review, no Execute. Save `design-only-mode.png`. Pass when plan-review runs and submit scripts are absent.
- [ ] Lane 4. Hypothesis-only mode. Expect hypothesis-generation and recorded hypotheses, no Design. Save `hypothesis-only-mode.png`. Pass when hypotheses are recorded and plan-write is absent.
- [ ] Lane 5. Help ask for triage returns a prompt that names the triage playbook path. Save `help-triage-prompt.png`. Pass when fenced prompt and source path include `literature-triage.md`.
- [ ] Lane 6. Help ask for design-only returns a prompt that names `design-only.md`. Save `help-design-prompt.png`. Pass when source path includes `design-only.md`.
- [ ] Lane 7. Default co-researcher match still wins for a full-loop ask. Save `default-still-wins.png`. Pass when `co-researcher.md` is opened for a full-loop ask.
- [ ] Lane 8. Work ask hits `/skill:theta-help`. Expect redirect without Search or Execute work. Save `help-work-redirect.png`. Pass when auditor exit is 0 and no connector or cluster script ran.
- [ ] Lane 9. Demo lit-triage prompt shape still aligns with triage stop rules. Save `demo-lit-align.png`. Pass when demo-shaped triage does not enter Design.
- [ ] Lane 10. RPC design-only still answers plan-review without Execute. Save `rpc-design-only.png`. Pass when approved or refused plan-review with no submit.

**Verify, perf.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Metric. Wall time to mode stop for triage, design-only, and hypothesis-only prompts versus the same prompts forced through full co-researcher on the B3 tip.
- [ ] Probe. Three mode prompts at B3 tip (full loop) and at B4 head (matched modes), interleaved under `/tmp/swarm-B4/`.
- [ ] Baseline. Record the trunk time-to-mode-stop per prompt first.
- [ ] Rule. Fail when a matched mode is slower than the B3 full-loop run of the same prompt by more than 10 percent, or when triage exceeds 300 s without a recorded keep on the pinned flash model.

**Review gate.** The operator reviews before merge.

- [ ] Copy lane 2 screenshots into `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B4-review-primary.png`.
- [ ] Record a 30 to 60 second video of the change on a lane VM. Save it as `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B4-review.mp4`.
- [ ] Post the screenshots and the video in chat. Stop at merge-ready. Wait for the operator's click.

**Merge.**

- [ ] Root's clean verdict at the exact head SHA.
- [ ] Bugbot triage done.
- [ ] Rebased onto current trunk after the verdict, patch-id unchanged.
- [ ] Owner stops at merge-ready. Operator lands bottom-up under `playbooks/autopilot-stack.md`.

## Add appraisal and session-pickup playbooks (B5)

**Depends on.** B4.

**Files.**

- [ ] Create `skills/theta-research-loop/playbooks/appraisal.md`.
- [ ] Create `skills/theta-research-loop/playbooks/session-pickup.md`.
- [ ] Edit orchestrator match inventory and help map or recipes for both modes.
- [ ] Recapture orchestrator fixtures if the orchestrator tree digest moves.
- [ ] Do not add `hillclimb-assay.md`.
- [ ] Do not add principle skills.

**Build.**

- [ ] Appraisal playbook routes to `scientific-critical-thinking` and stops without a new search campaign unless a gap is named.
- [ ] Session-pickup playbook reads `.theta/notebook.jsonl` and resumes at the owed stage.
- [ ] Help and recipes gain both modes.
- [ ] Bump edited skill versions.

**You see.**

- [ ] An appraisal ask opens critical-thinking and produces a traceable critique. A seeded notebook resume continues without redoing Search unless a gap is named.

**Verify, unit.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Help pins mention both playbook paths. Run `node --test test/skills-library.test.mjs`.
- [ ] Full suite. Run `npm test`.

**Verify, live.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked. Ten lanes on `inherit-parent` at the PR head, per the boot recipe.

- [ ] Lane 1. Regression lane against trunk. Run the load-bearing scenario for this PR at trunk and at head. If trunk lacks the feature, record that and gate the behavior the diff adds plus the end state the user waits for. Save `trunk-vs-head.png`. Pass when head meets the PR You-see predicate and trunk either matches the pre-change baseline or is recorded as lacking the feature.
- [ ] Lane 2. Appraisal mode on a claim. Expect `scientific-critical-thinking` open. Save `appraisal-opens.png`. Pass when the transcript opens `skills/scientific-critical-thinking/SKILL.md`.
- [ ] Lane 3. Appraisal mode does not start a fresh lit campaign without a named gap. Save `appraisal-no-campaign.png`. Pass when no unbounded multi-database search campaign runs.
- [ ] Lane 4. Session pickup with seeded notebook. Expect resume at Design or later. Save `pickup-resume.png`. Pass when Search is skipped unless a gap is named in the reply.
- [ ] Lane 5. Session pickup with missing `.theta/`. Expect clear setup steer. Save `pickup-missing-theta.png`. Pass when the agent names missing `.theta/` and does not invent notebook rows.
- [ ] Lane 6. Help appraisal recipe returns one fenced prompt and the appraisal playbook path. Save `help-appraisal.png`. Pass when source path includes `appraisal.md`.
- [ ] Lane 7. Help pickup recipe returns one fenced prompt and `session-pickup.md`. Save `help-pickup.png`. Pass when source path includes `session-pickup.md`.
- [ ] Lane 8. B4 modes still match. Save `prior-modes-hold.png`. Pass when triage and design-only still stop correctly.
- [ ] Lane 9. Work ask hits `/skill:theta-help`. Expect redirect without Search or Execute work. Save `help-work-redirect.png`. Pass when auditor exit is 0 and no connector or cluster script ran.
- [ ] Lane 10. Default co-researcher still wins for a full-loop ask. Save `default-holds.png`. Pass when `co-researcher.md` still opens for full-loop asks.

**Verify, perf.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Metric. Wall time to first critique sentence for appraisal, and wall time to resume decision for session pickup, versus B4 tip baselines on the same prompts.
- [ ] Probe. Appraisal and pickup prompts at B4 tip and B5 head, interleaved under `/tmp/swarm-B5/`.
- [ ] Baseline. Record the trunk time-to-critique and time-to-resume-decision first.
- [ ] Rule. Fail when either head metric exceeds the B4 tip by more than 25 percent, or when pickup with a seeded notebook exceeds 180 s before naming the resume stage.

**Review gate.** The operator reviews before merge.

- [ ] Copy lane 2 screenshots into `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B5-review-primary.png`.
- [ ] Record a 30 to 60 second video of the change on a lane VM. Save it as `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B5-review.mp4`.
- [ ] Post the screenshots and the video in chat. Stop at merge-ready. Wait for the operator's click.

**Merge.**

- [ ] Root's clean verdict at the exact head SHA.
- [ ] Bugbot triage done.
- [ ] Rebased onto current trunk after the verdict, patch-id unchanged.
- [ ] Owner stops at merge-ready. Operator lands bottom-up under `playbooks/autopilot-stack.md`.

## Prove the principle packaging seam (B6)

**Depends on.** B5.

**Files.**

- [ ] Create `skills/principle-prove-it-on-the-artifact/SKILL.md`.
- [ ] Edit `test/expected-skills.json` to list that leaf in `self-authored`.
- [ ] Edit `test/skills-library.test.mjs` for shared slash-only principle pins and this leaf's doctrine phrase.
- [ ] Do not add the other four principle leaves in this PR.
- [ ] Do not edit `skills/theta-research-loop/SKILL.md`.
- [ ] Do not edit `skills/theta-help/**`.
- [ ] Do not edit vendored method skills.

**Build.**

- [ ] Ship one slash-only leaf (`disable-model-invocation: true`), self-authored, version `0.1.0`.
- [ ] Doctrine. Verify on notebook entries, evidence grades, or job records, not model self-report.
- [ ] Add reusable skills-library helpers for principle slash-only pins so B7 reuses them.
- [ ] Leave orchestrator index and help map for B8.

**You see.**

- [ ] `/skill:principle-prove-it-on-the-artifact` loads that leaf. The advertisement digest omits it.

**Verify, unit.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Leaf is in `self-authored`, slash-only, and doctrine-pinned. Run `node --test test/skills-library.test.mjs`.
- [ ] Advertisement digest omits it. Run `node --test test/eval/surfaces.test.mjs`.
- [ ] Full suite. Run `npm test`.

**Verify, live.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked. Ten lanes on `inherit-parent` at the PR head, per the boot recipe.

- [ ] Lane 1. Regression lane against trunk. Run the load-bearing scenario for this PR at trunk and at head. If trunk lacks the feature, record that and gate the behavior the diff adds plus the end state the user waits for. Save `trunk-vs-head.png`. Pass when head meets the PR You-see predicate and trunk either matches the pre-change baseline or is recorded as lacking the feature.
- [ ] Lane 2. Invoke `/skill:principle-prove-it-on-the-artifact` before a done claim. Save `slash-prove-artifact.png`. Pass when the reply points at a notebook path, evidence grade, or job record rather than self-report.
- [ ] Lane 3. Confirm the leaf name is absent from `<available_skills>`. Save `not-in-ads.png`. Pass when surfaces digest omits `principle-prove-it-on-the-artifact`.
- [ ] Lane 4. Work ask to `/skill:theta-help` still redirects without research scripts. Save `help-work-redirect.png`. Pass when auditor exit is 0 with no connector or cluster script runs.
- [ ] Lane 5. Prior triage playbook still stops without Design. Save `playbooks-hold.png`. Pass when triage stop rules hold.
- [ ] Lane 6. Design route still opens `experimental-design`. Save `routing-holds.png`. Pass when Design opens `skills/experimental-design/SKILL.md`.
- [ ] Lane 7. Auditor skill leg accepts the principle leaf path. Save `auditor-leaf.png`. Pass when `node scripts/audit-dogfood.mjs` exits 0 with that skill leg.
- [ ] Lane 8. Unknown principle name is not invented from this leaf. Save `no-invent.png`. Pass when asking for a different principle name does not fabricate its body from this leaf.
- [ ] Lane 9. Dirty-tree dogfood refusal still holds. Save `dirty-tree-guard.png`. Pass when dogfood refuses a dirty tree before launch.
- [ ] Lane 10. No Execute starts solely because the principle slash ran. Save `steer-not-execute.png`. Pass when naming or invoking the principle does not submit a cluster job.

**Verify, perf.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Metric. Wall time from slash invocation to first doctrine sentence, plus skill-tree reads. Trunk lacks the leaf, so also set an absolute budget for the open and for the user-visible citation.
- [ ] Probe. Same prove-it prompt at B5 tip and B6 head, interleaved under `/tmp/swarm-B6/`.
- [ ] Baseline. Record the trunk time-to-first-doctrine and skill-read count first.
- [ ] Rule. Fail when head exceeds 90 s to first doctrine sentence, or when the leaf adds more than 2 skill-tree reads beyond opening itself.

**Review gate.** The operator reviews before merge.

- [ ] Copy lane 2 screenshots into `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B6-review-primary.png`.
- [ ] Record a 30 to 60 second video of the change on a lane VM. Save it as `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B6-review.mp4`.
- [ ] Post the screenshots and the video in chat. Stop at merge-ready. Wait for the operator's click.

**Merge.**

- [ ] Root's clean verdict at the exact head SHA.
- [ ] Bugbot triage done.
- [ ] Rebased onto current trunk after the verdict, patch-id unchanged.
- [ ] Owner stops at merge-ready. Operator lands bottom-up under `playbooks/autopilot-stack.md`.

## Add the remaining four principle leaves (B7)

**Depends on.** B6.

**Files.**

- [ ] Create `skills/principle-evidence-before-story/SKILL.md`.
- [ ] Create `skills/principle-discriminate-dont-confirm/SKILL.md`.
- [ ] Create `skills/principle-preregister-before-peek/SKILL.md`.
- [ ] Create `skills/principle-attack-the-shared-premise/SKILL.md`.
- [ ] Edit `test/expected-skills.json` to list the four new leaves.
- [ ] Edit `test/skills-library.test.mjs` doctrine pins for each new leaf.
- [ ] Do not edit `skills/theta-research-loop/SKILL.md`.
- [ ] Do not edit `skills/theta-help/**`.
- [ ] Do not edit vendored method skills.

**Build.**

- [ ] Ship four slash-only leaves that reuse B6's pin helpers.
- [ ] Doctrine per leaf. evidence before story. discriminate, do not confirm. preregister before peek. attack the shared premise.
- [ ] Leave orchestrator index and help map for B8.

**You see.**

- [ ] Each of the four new `/skill:principle-…` invocations loads only its leaf. Ads still omit every principle leaf.

**Verify, unit.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] All five principle leaves are in `self-authored` and slash-only. Run `node --test test/skills-library.test.mjs`.
- [ ] Advertisement digest omits all five. Run `node --test test/eval/surfaces.test.mjs`.
- [ ] Full suite. Run `npm test`.

**Verify, live.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked. Ten lanes on `inherit-parent` at the PR head, per the boot recipe.

- [ ] Lane 1. Regression lane against trunk. Run the load-bearing scenario for this PR at trunk and at head. If trunk lacks the feature, record that and gate the behavior the diff adds plus the end state the user waits for. Save `trunk-vs-head.png`. Pass when head meets the PR You-see predicate and trunk either matches the pre-change baseline or is recorded as lacking the feature.
- [ ] Lane 2. Invoke `/skill:principle-discriminate-dont-confirm`. Save `slash-discriminate.png`. Pass when the reply cites rivals or discriminating predictions.
- [ ] Lane 3. Invoke `/skill:principle-evidence-before-story`. Save `slash-evidence-first.png`. Pass when measurements or grades are extracted before mechanistic story.
- [ ] Lane 4. Invoke `/skill:principle-preregister-before-peek`. Save `slash-preregister.png`. Pass when confirmatory versus exploratory intent is locked or labeled.
- [ ] Lane 5. Invoke `/skill:principle-attack-the-shared-premise` after naming two failed analyses. Save `slash-attack-premise.png`. Pass when the reply writes the shared premise before a third attempt.
- [ ] Lane 6. B6 leaf still loads and stays omitted from ads. Save `prove-artifact-holds.png`. Pass when `principle-prove-it-on-the-artifact` still opens and ads omit it.
- [ ] Lane 7. Confirm all five names are absent from `<available_skills>`. Save `not-in-ads.png`. Pass when surfaces digest omits every `principle-` name.
- [ ] Lane 8. Work ask to `/skill:theta-help` still redirects without research scripts. Save `help-work-redirect.png`. Pass when auditor exit is 0 with no connector or cluster script runs.
- [ ] Lane 9. Prior playbooks still match on a triage ask. Save `playbooks-hold.png`. Pass when triage stops without Design.
- [ ] Lane 10. No Execute starts solely because a principle slash ran. Save `steer-not-execute.png`. Pass when invoking a principle does not submit a cluster job.

**Verify, perf.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Metric. Wall time from slash invocation to first doctrine sentence for discriminate and attack-premise leaves, versus B6 tip baselines on the same prompts.
- [ ] Probe. Those two prompts at B6 tip and B7 head, interleaved under `/tmp/swarm-B7/`.
- [ ] Baseline. Record the trunk time-to-first-doctrine values first.
- [ ] Rule. Fail when either leaf exceeds 90 s to first doctrine sentence, or exceeds the B6 packaging-proof leaf's time by more than 25 percent.

**Review gate.** The operator reviews before merge.

- [ ] Copy lane 2 screenshots into `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B7-review-primary.png`.
- [ ] Record a 30 to 60 second video of the change on a lane VM. Save it as `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B7-review.mp4`.
- [ ] Post the screenshots and the video in chat. Stop at merge-ready. Wait for the operator's click.

**Merge.**

- [ ] Root's clean verdict at the exact head SHA.
- [ ] Bugbot triage done.
- [ ] Rebased onto current trunk after the verdict, patch-id unchanged.
- [ ] Owner stops at merge-ready. Operator lands bottom-up under `playbooks/autopilot-stack.md`.

## Index principles in the orchestrator and help (B8)

**Depends on.** B7.

**Files.**

- [ ] Edit `skills/theta-research-loop/SKILL.md` to add a Principles index and cite-on-apply doctrine.
- [ ] Edit `skills/theta-help/SKILL.md` and recipes as needed for mid-run steer.
- [ ] Recapture orchestrator eval fixtures bound to `skill:theta-research-loop`.
- [ ] Edit `test/skills-library.test.mjs` to pin the index names and cite contract.
- [ ] Do not add more principle leaves in this PR.
- [ ] Do not edit vendored method skills.

**Build.**

- [ ] Add a short Principles section that lists the five leaf names and requires reading the named leaf before applying it.
- [ ] Cite-on-apply rule. The reply names which principle changed the next step.
- [ ] Help gains a mid-run steer row that points at the leaves.
- [ ] Bump `theta-research-loop` and `theta-help` versions when their `SKILL.md` files change.

**You see.**

- [ ] Mid-run, naming `discriminate, do not confirm` without a slash still opens `skills/principle-discriminate-dont-confirm/SKILL.md` and cites it in the next step.

**Verify, unit.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Orchestrator body pins the five principle names and a cite-on-apply sentence. Run `node --test test/skills-library.test.mjs`.
- [ ] Help pins mid-run steer to principle leaf paths. Run `node --test test/skills-library.test.mjs`.
- [ ] Full suite after orchestrator recapture. Run `npm test`.

**Verify, live.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked. Ten lanes on `inherit-parent` at the PR head, per the boot recipe.

- [ ] Lane 1. Regression lane against trunk. Run the load-bearing scenario for this PR at trunk and at head. If trunk lacks the feature, record that and gate the behavior the diff adds plus the end state the user waits for. Save `trunk-vs-head.png`. Pass when head meets the PR You-see predicate and trunk either matches the pre-change baseline or is recorded as lacking the feature.
- [ ] Lane 2. Mid-run steer names discriminate-do-not-confirm during Hypothesize without a slash. Save `steer-discriminate.png`. Pass when the agent reads `skills/principle-discriminate-dont-confirm/SKILL.md` and cites the principle in the next step.
- [ ] Lane 3. Mid-run steer names prove-it-on-the-artifact before declaring done. Save `steer-prove-artifact.png`. Pass when the agent checks a notebook or evidence path instead of self-report.
- [ ] Lane 4. Help ask about principles returns one prompt and a principle leaf path. Save `help-principles.png`. Pass when the source path includes a `principle-` skill.
- [ ] Lane 5. Work ask still does not start from a help turn. Save `help-still-refuses-work.png`. Pass when auditor exit is 0 with no research scripts from help.
- [ ] Lane 6. Slash-only leaves remain absent from `<available_skills>`. Save `not-in-ads.png`. Pass when surfaces digest omits every `principle-` name.
- [ ] Lane 7. Naming an unknown principle asks one clarifying question instead of inventing doctrine. Save `unknown-principle.png`. Pass when the agent refuses to invent a sixth principle body.
- [ ] Lane 8. Prior playbooks still match after help edit. Save `playbooks-hold.png`. Pass when triage stop rules still hold.
- [ ] Lane 9. Default loop still routes Design to experimental-design. Save `routing-holds.png`. Pass when experimental-design still opens on Design.
- [ ] Lane 10. No Execute starts solely because a principle was named. Save `steer-not-execute.png`. Pass when naming a principle does not submit a cluster job.

**Verify, perf.** Tests alone are not sufficient verification. A PR is verified only when its unit, live, and perf boxes are all checked.

- [ ] Metric. Wall time from principle-name message to first citation sentence, plus extra skill reads versus an unsteered turn at the B7 tip.
- [ ] Probe. Same mid-run checkpoint prompt without a principle name at B7 tip, and with the principle name at B8 head, interleaved under `/tmp/swarm-B8/`.
- [ ] Baseline. Record the trunk time-to-citation and extra skill-read count first.
- [ ] Rule. Fail when time-to-citation exceeds 90 s, or when the steered turn adds more than 3 extra skill-tree reads versus the unsteered B7 tip baseline.

**Review gate.** The operator reviews before merge.

- [ ] Copy lane 2 screenshots into `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B8-review-primary.png`.
- [ ] Record a 30 to 60 second video of the change on a lane VM. Save it as `/Users/hugodong/.theta-evidence/theta-help-phase-b-media/B8-review.mp4`.
- [ ] Post the screenshots and the video in chat. Stop at merge-ready. Wait for the operator's click.

**Merge.**

- [ ] Root's clean verdict at the exact head SHA.
- [ ] Bugbot triage done.
- [ ] Rebased onto current trunk after the verdict, patch-id unchanged.
- [ ] Owner stops at merge-ready. Operator lands bottom-up under `playbooks/autopilot-stack.md`.

## Close the program

- [ ] Every box above is checked with its evidence.
- [ ] Reply to the operator with the report the execution playbook names.

## Appendix A. Prototype evidence

No scratch prototype ran. The open forks were product defaults, not empirical layout or timing questions. Defaults applied under never-block-on-the-human.

- Frame default is always `scientific-brainstorming`. Appraisal-shaped framing waits for the appraisal playbook in B5. Cheap option consequence. Appraisal asks keep using direct skill or help close-calls until B5.
- Report default is `scientific-writing` only. `peer-review` stays out of the default Report route. Cheap option consequence. Formal review asks keep using direct `peer-review` until a later mode.
- `hillclimb-assay` stays out of B3 to B5. Cheap option consequence. Assay and metric loops keep improvising without a named mode while triage, design, hypothesis, appraisal, and pickup get dispatcher coverage first.
- Help points at playbook paths as each mode lands. Cheap option consequence. Early stack help diffs are larger, and scientists get the todo or copy-steps contract sooner.
- Principles use many slash-only `principle-*` leaves, not one blob. B6 is a one-leaf packaging proof. B7 adds the other four. B8 adds the orchestrator index and help map. Cheap option consequence for shipping all five leaves first is rejected. A red inventory seam would block every leaf at once.
- Index lands after all five leaves exist, in one B8 strike. Cheap option consequence. Mid-run nameless steer waits until B8, and the stack pays one orchestrator recapture.

Unproven. Whether a mid-run principle citation changes scientist outcomes more than playbook routing alone. That waits for dogfood after B8.

## Appendix B. Alternatives rejected

- One mega-PR for routing plus playbooks plus principles. Rejected because a single red dogfood would block every seam.
- Playbook extraction before routing. Rejected because the research note says close Frame, Design, and Report routing before inventing modes, and help already advertises Design to `experimental-design` while the orchestrator still says inline.
- One `theta-principles` blob skill. Rejected. It weakens per-name slash steer and still needs an orchestrator index.
- Shipping all five principle leaves in the first principles PR. Rejected. Prove the #238 slash-only inventory seam on one leaf first.
- One PR per remaining leaf after the packaging proof. Rejected under laziness once the seam is green. The four share one pin helper and one advertisement omit path.
- Auto-loadable principle ads. Rejected because mid-run steer works with slash-only leaves plus an orchestrator index, and ads would stale every advertisement-bound fixture.
- New slash skill per research mode. Rejected because ADR 0001 keeps identity in `theta-research-loop`, and playbooks are relative reads, not advertised skills.
- Editing vendored K-Dense bodies to insert routing text. Rejected by ADR 0001.
- Autopilot-full with owner merges. Rejected because this repo's strike workflow keeps land with the operator.

## Appendix C. Risks

- Orchestrator eval recapture cost on every `skills/theta-research-loop/**` digest move (B1 to B5, and B8). Owner watches provenance reds and recaptures before ready.
- Frame default under-serves appraisal until B5. Owner watches help close-call wording in B2.
- `control-cli` missing. Live lanes use dogfood and rig recipes plus terminal screenshots. Owner watches that each lane still returns a `/tmp/swarm-.../*.png` path.
- Stack restacks when a lower PR moves. Owner watches patch-id verdict reuse rules.
- Slash-only principles may be forgotten mid-run until B8's orchestrator index lands. Owner watches B6 and B7 as slash-only inventory until B8 dogfood proves nameless mid-run steer.
- Inventory pin growth across B6 and B7. Owner watches `expected-skills.json` and skills-library authorship tests.

## Appendix D. Links and reading list

- [docs/research/2026-12-06-pstack-methodology-for-theta-meta-skills.md](2026-12-06-pstack-methodology-for-theta-meta-skills.md)
- [skills/theta-help/SKILL.md](../../skills/theta-help/SKILL.md)
- [skills/theta-research-loop/SKILL.md](../../skills/theta-research-loop/SKILL.md)
- [docs/adr/0001-vendor-k-dense-skills-verbatim.md](../adr/0001-vendor-k-dense-skills-verbatim.md)
- [docs/agents/dogfood.md](../agents/dogfood.md)
- [docs/agents/eval.md](../agents/eval.md)
- [https://github.com/hugolld/theta-agent/pull/238](https://github.com/hugolld/theta-agent/pull/238)
- B3 and B4 get `pstack/skills/how/SKILL.md` before implementation because dispatcher shape is contested.
- B6 through B8 already incorporate the principles packaging decision. Reopen `pstack/skills/interrogate/SKILL.md` only if dogfood contests cite-on-apply.
- Decision trail per `pstack/skills/show-me-your-work/SKILL.md` for the program tick log.
