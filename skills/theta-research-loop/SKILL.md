---
name: theta-research-loop
description: Walks a research task through Theta's six-stage co-researcher loop — frame, search, hypothesize, design, execute, report — routes each stage into the skill library, and records each stage's output into the project notebook. Use when starting or structuring research. Literature reviews route to literature-review, searches and lookups on PubMed, arXiv, and Semantic Scholar route to theta-lit-search, hypothesis work routes to hypothesis-generation, design work routes to experimental-design, framing work routes to scientific-brainstorming, report work routes to scientific-writing, and recording at any stage routes to theta-notebook, whose recorder appends dated provenance entries to the research project's notebook.
license: MIT
metadata:
  version: "0.7.0"
  authorship: self-authored
---

# Theta research loop

This skill is Theta's own voice (the **orchestrator**, per ADR 0001): it turns a
scientist's request into a disciplined loop and routes each stage into the
skill library. It carries no domain methods of its own — the
library holds the methods; this skill holds the order and the provenance
discipline. Recording is part of that order: what a stage records — the loop
table's Records column, plus the cross-cutting decision and confidence
entries — lands in the **project notebook** (ADR 0003) through
`theta-notebook`, so the loop's trace accumulates across sessions instead of
dying with the transcript.

## The loop

| Stage | Question answered | Routed skill | Records |
|---|---|---|---|
| 1. Frame | What is being asked, and what counts as an answer? | `scientific-brainstorming` | — (scoping calls become decision entries) |
| 2. Search | What is already known? | `literature-review`, `theta-lit-search` | evidence items |
| 3. Hypothesize | Which candidate explanations survive? | `hypothesis-generation` | hypotheses |
| 4. Design | What test would discriminate? | `experimental-design` | methods; the plan object, and the plan-review gate's plan citation |
| 5. Execute | What do the data say? | `hebmu-cluster-slurm` (cluster jobs; other execution inline for now) | observations; the compute run's method entry (its evidence item is the job record) |
| 6. Report | What follows, with what uncertainty? | `scientific-writing` | — (reports read what earlier stages recorded) |

Routing and recording rule: at each stage, invoke the routed skill by name
before improvising, and record the stage's output through `theta-notebook`
before moving on. The Records column names what each stage records; decision
and confidence entries are cross-cutting — no stage owns them, and any stage
that sets a direction or moves a judgment records one.
Where no skill is routed yet, run the stage inline and keep its
artifacts (search strings, hypothesis records, analysis plans) so a later skill
can pick them up without rework.

## Stage discipline

1. **Frame** — route to `scientific-brainstorming` before Search. Restate the
   question in the scientist's terms. Name success criteria, constraints, and
   what would count as a negative result. Record the frame before any
   searching starts; a scoping call made here is a decision entry.
   Appraisal-shaped asks (critique of an existing claim or paper without a new
   search campaign) close-call to `scientific-critical-thinking` — that is not
   the Frame default.
2. **Search** — route to `literature-review` for systematic or scoping
   reviews, and to `theta-lit-search` for searches and lookups on PubMed,
   arXiv, and Semantic Scholar (its doctrine keeps `paper-lookup` general for
   every other database). Track coverage and gaps; unreviewed web output never
   stands in for full-text assessment. Record what the search showed through
   `theta-notebook`: a claim read off a search output is an observation entry,
   and that output is its evidence item — content-addressed snapshot with its
   evidence grade.
3. **Hypothesize** — route to `hypothesis-generation`. A hypothesis is a
   proposal to challenge: demand discriminating predictions and named rivals.
   Record each hypothesis worth carrying forward, with the connector output
   that motivated it as its evidence.
4. **Design** — route to `experimental-design` before improvising methods,
   data, or controls that could reject the hypothesis. State the analysis
   plan before looking at results. Record the chosen method and the discarded
   ones — the reason a design lost is provenance too; a motivating search
   rides along as evidence when one exists. The plan object write and the
   plan-review gate stay orchestrator-owned: state the run's plan as the
   **plan object** through `theta-notebook`'s recorder plan op
   (`--plan-write`), which reports the plan's path and its plan revision. The
   plan object lives in the research project's own `.theta/plans/` — project
   state, never scratch. Create the project's `.theta/` before the first plan
   write (the recorder refuses it with exit 2 while the directory is absent);
   whether `.theta/` is versioned is the researcher's choice — in this repo's
   own dogfood runs it is gitignored, so clean-tree proofs hold. Then call
   the plan-review gate: the `theta_plan_review` tool, passing the recorded
   plan path — a Design step in its own right, owed whenever the loop reaches
   Design, whether or not Execute work follows. Proceed only on its approval.
   The durable approval rule is stated so it is known: an approval recorded
   for the plan's current revision satisfies the stop with no dialog; a
   hand-edited plan (or a `--plan-update`) is a new plan revision and needs a
   new approval; a refusal executes nothing, this run — and recorded, it
   refuses the same plan revision without asking again, so a new attempt
   needs a new plan revision. After the gate answers its confirm — approval
   or refusal — record the verdict through the recorder as a plan citation
   (`--decision ... --plan-cite <plan-id> --revision <the revision the gate
   named> --verdict approved|refused`), so the decision outlives the session
   and future stops pass without asking. When the gate passed on the durable
   approval, that decision entry already exists — never record it twice.
5. **Execute** — run the code and analyses, only after the plan-review gate
   approved the plan (a refusal executes nothing, this run). Cluster jobs route to
   `hebmu-cluster-slurm`, whose doctrine walks the whole lifecycle: stage the
   inputs, submit (the script gate confirms), poll with discipline, fetch
   the artifacts, and record — the job record (job ID, gateway, template,
   argument digest, artifact manifest, final state) rides a method entry
   through `theta-notebook`, graded `re-executed` when the artifacts were
   fetched, `asserted` otherwise, and the report names the job ID so a
   later session can resume it. Record provenance at every step: inputs,
   versions, commands, outputs. Each result read off an output is an
   observation; when it backs a recorded hypothesis, link its evidence to
   that hypothesis.
6. **Report** — route to `scientific-writing`. Results with uncertainty,
   limitations, and citations. Separate what the data show from what the
   scientist should decide. Every claim in the report traces to a recorded
   entry; a direction set here is a decision entry, a judgment on a hypothesis
   a confidence entry.

## Provenance discipline

Every stage output names its inputs: which skill ran, which sources and files
entered, which scripts produced which artifact. What the loop records is
dated provenance entries, written by `theta-notebook`'s recorder script and
never hand-edited; a failed append is a failure, never silently skipped.
Recording is not loop-bound: a standalone
literature search outside this loop leaves the same trace, because any session
that finds evidence records it. The loop's value to a scientist is an
auditable record that outlives the session, not only an answer.

## Boundaries

- The orchestrator sequences the library; it does not replace it.
- The orchestrator never writes the notebook itself: every entry routes
  through `theta-notebook`'s recorder script.
- No stage may skip the human gates the routed skills define (ethics, safety,
  data governance).
- No stage skips the plan-review gate between Design and Execute either: the
  package ships the gate itself (`theta_plan_review`), and this doctrine is
  where it is enforced — Execute never starts on a refused stop; the
  refusal is provenance, and a new attempt at a new plan revision needs a
  new approval.
- Inline stages are explicit placeholders: they improve as the library grows at
  re-syncs and later milestones, and they are not reinvented here.
