---
name: theta-help
description: Guides scientists through Theta setup, the research loop, and picking the skill or stage for a task. Type /skill:theta-help with a question. Does not start research.
disable-model-invocation: true
license: MIT
metadata:
  version: "0.1.0"
  authorship: self-authored
---

# Theta help

Answer the scientist's question about Theta. Hand them one prompt they can send. Link the file the answer came from. For a help question, do not start the work. A research run spends real tokens and writes project notebook evidence, so let them send the prompt.

A message that asks for work, such as "run a lit search on DOACs and NSAIDs" or "use the research loop to design this study", is not a help question. Tell them to invoke `theta-research-loop` (or the routed leaf) with a ready prompt, and stop. Do not call `theta-lit-search`, `theta-notebook`, or `hebmu-cluster-slurm` scripts from a help turn. Do not enter Search, Execute, or any other loop stage as work.

This file maps questions to the skills and docs that hold the answers. Those files own the details. Read the file you route to before you quote it, and trust it when it disagrees with this map.

## Find out what they need

Infer the need from the message and the conversation. A named situation goes straight to its section. If the need is still unclear, ask one multiple-choice question with these options, then answer only the section they pick:

- Get set up
- Start research with the research loop
- Pick a skill or stage for a situation
- Fix a run that went wrong
- Understand what Theta recorded

Check state that changes the answer, and mention it only when it does:

- No `.theta/` in the project cwd means the project notebook and plan files cannot be written yet. The recorder refuses with exit 2 until `.theta/` exists.
- No `~/.config/theta/cluster.json` (or `THETA_CLUSTER_CONFIG`) means the fixed-script cluster path cannot connect. Mention that only when the question is about compute submit or fetch.
- No `.theta/skills.json` with an enabled pack means pool skills stay unloaded. Mention `/` setup for packs when the question needs a pool skill.

## Get set up

1. Install or load the theta package (`theta --dev` from a checkout, or the published package with `pi -e`).
2. Create the research project's `.theta/` before the first notebook or plan write.
3. For cluster jobs, place a connection config the fixed scripts can read (docs show placeholders only).
4. Start real work with `theta-research-loop`, a goal, and a check that can pass or fail.

Offer to word their first prompt with them, per [`references/prompting.md`](references/prompting.md).

## Start research with the research loop

`theta-research-loop` is the orchestrator. It walks Frame, Search, Hypothesize, Design, Execute, Report, routes each stage into the skill library, and records through `theta-notebook`. A good prompt states the goal and how to tell it is done. It does not list skills. Read [`references/prompting.md`](references/prompting.md) before you help word one. The orchestrator lives at [`../theta-research-loop/SKILL.md`](../theta-research-loop/SKILL.md).

## Pick a skill or stage

The default for non-trivial research is `theta-research-loop`, which runs the other skills as stages need them. Name a skill directly when the scientist wants more or less than a full loop.

| The scientist wants to | Skill or path | Source |
|---|---|---|
| Do non-trivial research with provenance | `theta-research-loop` | [`../theta-research-loop/SKILL.md`](../theta-research-loop/SKILL.md) |
| Narrow papers / lit triage first | Search via `theta-lit-search`; record keeps | [`../theta-lit-search/SKILL.md`](../theta-lit-search/SKILL.md), [`../../prompts/demo-lit-triage.md`](../../prompts/demo-lit-triage.md) |
| Systematic or scoping review | `literature-review` | [`../literature-review/SKILL.md`](../literature-review/SKILL.md) |
| Turn an observation into testable candidates | `hypothesis-generation` | [`../hypothesis-generation/SKILL.md`](../hypothesis-generation/SKILL.md) |
| Design-only (no Execute) | Design + `experimental-design` + plan-review gate | [`../experimental-design/SKILL.md`](../experimental-design/SKILL.md), [`../theta-research-loop/SKILL.md`](../theta-research-loop/SKILL.md) |
| Appraise a claim (GRADE / risk of bias) | `scientific-critical-thinking` | [`../scientific-critical-thinking/SKILL.md`](../scientific-critical-thinking/SKILL.md) |
| Record or resume from the project notebook | `theta-notebook` | [`../theta-notebook/SKILL.md`](../theta-notebook/SKILL.md) |
| Run a cluster job | `hebmu-cluster-slurm` after an approved plan | [`../hebmu-cluster-slurm/SKILL.md`](../hebmu-cluster-slurm/SKILL.md) |

Close calls:

- Lit triage is Search + record. A systematic review is `literature-review`.
- Design-only stops at the plan-review gate. Execute never starts on a refused plan.
- Stuck mid-loop: resume from the project notebook. Do not restart Search unless a named gap requires it.

## Fix a run that went wrong

| Symptom | Fix |
|---|---|
| Help doctrine appeared mid research without `/skill:theta-help` | It should not. This skill is slash-only (`disable-model-invocation`). Start help only with `/skill:theta-help`. |
| A help question started a search or notebook write | Steer: help hands a prompt; it does not run the loop. Re-invoke `/skill:theta-help` and ask for the prompt only. |
| Plan-review refused Execute | Recorded refusal is provenance. Revise the plan (new plan revision) before trying again. |
| Cluster script refused before connect | Check the connection config path and shape. Docs use placeholders only. |
| Pack skill missing from the session | Enable the pack in `.theta/skills.json` and confirm class allowance. |

## Understand what Theta recorded

Point at `.theta/notebook.jsonl` and evidence under `.theta/evidence/`. Use `/notebook` when the interactive command is available. Source: [`../theta-notebook/SKILL.md`](../theta-notebook/SKILL.md).

## Reply

Lead with the answer. Give at most one example prompt in a fenced code block, adapted from [`references/recipes.md`](references/recipes.md) when one fits, then the path of the file the answer came from. Keep it short unless the scientist asked for the whole map.
