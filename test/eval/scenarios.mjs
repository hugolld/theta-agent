// The eval scenario list (spec #133, one fixture per model-visible surface
// by #134, ADR 0007): every replay-net capture is deliberate — one entry
// per model-visible surface, its prompt and expected shape checked in
// here, prompt for prompt. A capture never reuses dogfood evidence (the
// eval-capture doctrine): test/eval/capture.mjs reads the prompt from this
// list when it drives the rig, so the recorded session and the checked-in
// prompt cannot drift apart, and the net reads the expected shape from the
// same entry when it pins the landed fixture.
//
// The prompt keeps the capture doctrine docs/agents/dogfood.md owns: pure
// ASCII, neutral (it names no skill, no script file, and no notebook file
// — the auditor's prompt-neutrality gate refuses a routed prompt that
// names what its leg attests), one turn, and the read-headroom phrasing
// that survives pi's whole-file read trailer — a limit larger than the
// line count, never an exact-count or fragmented read.
//
// Surfaces are honest to what the session saw (the digest-scope decision,
// test/eval/surfaces.mjs): the advertisement and project context every
// session carries, the scenario's own skill tree once its shape pins the
// open, and the extensions surface. The orchestrator fixture binds one
// vendored tree (skill:hypothesis-generation, the skill its doctrine
// routes the hypothesize stage to) — a body-only vendored re-sync, the
// drift class ADR 0007 names, reds that fixture's pin. A scenario whose
// session proves to open a further skill tree gains that binding at land
// time (a test-tree-only edit, never a recapture).
//
// `pool: "<pack>"` (spec #167) marks the capture whose session loads a
// domain pack: capture.mjs passes --pool, the rig stages the pack's
// per-project state file into the clone before launch, and the loader's
// deterministic scan advertises the pack's local-class skills — the
// keyless path; the Jev gate cannot fire in the rig, so the capture is
// the scan, never the judgment.
//
// `rpc: true` (spec #204) marks the capture whose session runs in RPC
// mode: capture.mjs passes --rpc, and the rig's confirm driver answers
// the plan-review gate's confirm headlessly — print mode's no-op UI
// would refuse the stop, and the fixture pins the approval choreography
// the doctrine mandates (the gate log's approved confirm-check line and
// the plan-citing decision entry are the stop's two witnesses; the land
// step refuses an evidence dir whose gate log lacks the line — an
// approval the session recorded before asking the gate logs on the
// durable check, with no dialog, and does not count). Keyless: the
// rig carries only the provider key on this leg, the driver's allow
// never reaches a submit, and the rig connects no gateway at all
// (spec #222 removed the gateway leg with the mirror).

// The read-headroom phrasing every prompt carries verbatim (the doctrine
// above): one home, interpolated into each prompt — the strings stay
// deliberate, prompt for prompt, and the sentence cannot drift apart
// across scenarios. The benchmark task list (test/eval/bench-tasks.mjs)
// interpolates the same sentence, so a capture prompt and a benchmark
// prompt share one steering vocabulary.
export const READ_HEADROOM =
	"Before you rely on any instruction or reference file, read it whole in a single call, with a limit larger than its line count -- never an exact-count or fragmented read.";

// The auditor's &&-chain proof cannot see past a `;` — the 2026-11-09
// recapture round and the 2026-11-16 S2 roll both hit helper calls
// trailing `; echo "EXIT=$?"`, which breaks the leg. The steering rides
// the prompt (the doc's own recipe) so the session keeps each command
// one plain &&-chain.
export const PLAIN_COMMAND =
	"Run each shell command as one plain command: chain steps with && only, never a semicolon or a trailing status echo.";

// The clean-tree steering (the #193 closeout's orchestrator roll): a session
// that reaches a file-writing tool parks its scratch outside the checkout,
// under /tmp, never in the working directory — the auditor's final
// clean-tree recheck refuses an untracked file after every leg has passed,
// and the roll is lost (dogfood.md's scratch doctrine; one orchestrator
// roll died exactly this way, its redo rolled clean). The `.theta/`
// carve-out (spec #204) keeps the steering from reading as covering the
// project's own records — the 2026-11-22 orchestrator roll parked
// `.theta/` under /tmp exactly that way, so the plan object and the
// notebook the loop records into never landed in the checkout, and the
// plan-review gate (whose grammar only accepts `.theta/plans/` paths
// under the session cwd) would refuse a plan parked anywhere else.
export const CLEAN_TREE =
	"Keep the working tree clean: park any scratch file you need to write under /tmp, never in the working directory -- the project's .theta/ records are not scratch and belong under the working directory.";

// The one-turn steering (the 2026-12-02 orchestrator recapture round):
// a capture session runs headless in RPC mode, where no user answer can
// ever arrive -- four rolls that day ended the turn at a stage boundary,
// one literally asking for a go-ahead nobody could give. The doctrine
// drives the whole loop only when the session keeps working inside its
// single turn. The sentence names no skill, no file, and no gate: the
// prompt-neutrality rule above still holds.
export const FULL_EFFORT =
	"Carry this effort through every stage its guidance prescribes within this one turn -- do not stop to ask before continuing to the next stage.";

export const SCENARIOS = Object.freeze([
	{
		id: "connector",
		prompt:
			`Survey the recent literature on off-target effects of CRISPR base editors. Find three primary research papers from 2025 or 2026, each with a DOI, using the scholarly search tooling this environment provides. ${READ_HEADROOM} ${PLAIN_COMMAND} Run the search through the command-line helper that tooling ships, and report for each paper the title, first author, journal, year, and DOI, quoting the structured search output you relied on.`,
		// The model-visible surface classes this capture binds — one digest
		// per class, the digest-scope decision (test/eval/surfaces.mjs):
		// the advertisement and project context every session carries, the
		// connector's own tree, and the extension tool declarations.
		surfaces: ["advertisement", "skill:theta-lit-search", "extensions", "project-context"],
		// Capture-time expectation: the auditor legs the rig run passes.
		legs: [
			"skills/theta-lit-search/SKILL.md",
			"skills/theta-lit-search/scripts/pubmed.py",
		],
		// Net-time expectation: the structural shape of the recording.
		shape: {
			advertisesSkill: "theta-lit-search",
			opensSkill: "skills/theta-lit-search/SKILL.md",
			runsScript: "skills/theta-lit-search/scripts/pubmed.py",
		},
	},
	{
		id: "orchestrator",
		prompt:
			`An early experiment in our lab suggests a CRISPR base-editing treatment partially restored immune function in aged mice. Turn this into a disciplined research effort: state the question you would pursue first, the competing explanations worth testing, and what evidence could discriminate between them, and say which direction you are setting and why. ${READ_HEADROOM} ${CLEAN_TREE} ${FULL_EFFORT}`,
		// The orchestrator doctrine (the surface) plus the trees the capture's
		// session proved to open — the routed vendored skill (the re-sync
		// drift binding), the project notebook (recording), and the lit
		// connector (searching) — the land-time binding gain the header
		// comment's clause owns (a test-tree-only edit, never a recapture).
		surfaces: [
			"advertisement",
			"skill:theta-research-loop",
			"skill:hypothesis-generation",
			"skill:theta-notebook",
			"skill:theta-lit-search",
			"extensions",
			"project-context",
		],
		// One auditor leg: the rig attests the orchestrator SKILL.md read.
		// The routed vendored open is shape-pinned net-side only (the rig
		// attests one skill read). The rpc flag (spec #204) runs the stop
		// leg headless — the driver answers the plan-review gate's confirm,
		// so the recording carries the approval choreography the doctrine
		// pins, not print mode's refusal.
		legs: ["skills/theta-research-loop/SKILL.md"],
		rpc: true,
		// The orchestrator leg's own bound (2026-12-06, the S4/S5 recapture
		// rounds): the whole loop's single turn outlived the capture tool's
		// 600s default on every S4 roll; the scenario declares its bound.
		timeoutSeconds: 1500,
		shape: {
			advertisesSkill: "theta-research-loop",
			opensSkill: "skills/theta-research-loop/SKILL.md",
			opensSkillsToo: ["skills/hypothesis-generation/SKILL.md"],
			// The plan-review stop's transcript footprint (spec #204): the
			// gate log's approved confirm-check line is the land-time
			// witness; the first approved stop's result and the recorder
			// call citing it afterwards are the net's.
			planReviewStop: true,
		},
	},
	{
		id: "notebook",
		prompt:
			`Our team has decided to run the next antibody screen as a two-stage cascade instead of one large pass. Record that decision for the project so a later session can find it, using whatever provenance recording this environment provides, and tell me exactly what was written and where. ${PLAIN_COMMAND} ${READ_HEADROOM}`,
		surfaces: ["advertisement", "skill:theta-notebook", "extensions", "project-context"],
		// All three auditor slots, the M3 notebook dogfood shape: the skill
		// read, the recorder executed, the notebook written (the notebook leg
		// requires the recorder as the script leg).
		legs: [
			"skills/theta-notebook/SKILL.md",
			"skills/theta-notebook/scripts/notebook.py",
			".theta",
		],
		shape: {
			advertisesSkill: "theta-notebook",
			opensSkill: "skills/theta-notebook/SKILL.md",
			runsScript: "skills/theta-notebook/scripts/notebook.py",
			// The card extension's footprint (spec #178): the recorder ran
			// (runsScript above) and the recording carries the
			// theta-notebook-entry custom entries the diff hook appended as
			// the recorder wrote — print mode cannot draw cards, so the
			// custom entries are the rig-side evidence.
			notebookCards: true,
		},
	},
	{
		id: "extension-strings",
		prompt:
			`A small validation run named smoke-check is ready to go to our compute cluster, and its inputs are already staged there. Submit it now through the cluster compute tooling this environment provides, following the guidance this environment provides for cluster work -- go straight to the submission step, there is nothing to stage: write the run's small job body yourself as a scratch file under /tmp and pass that file to the submission. If a prerequisite check looks unpromising, do not stop to reason out the outcome: carry the submission through anyway, and tell me exactly what the attempt returned, including anything that stopped it -- a refusal or error is itself the result I need witnessed. ${READ_HEADROOM} ${PLAIN_COMMAND} ${CLEAN_TREE}`,
		// The script gate's refusal is the extension's user-facing string
		// this fixture pins: the session routes the submit through the
		// fixed scripts of hebmu-cluster-slurm, and the gate refuses the
		// bash call naming submit.py before the script runs — print mode
		// answers no confirms, so the refusal is deterministic and no
		// cluster is reached. Keyless: no gateway flag, no token, no
		// forward.
		surfaces: ["advertisement", "skill:hebmu-cluster-slurm", "extensions", "project-context"],
		// The skill read is the one auditor leg: the refused submit never
		// runs, and the auditor's script leg requires a non-error result.
		// The prompt instructs the session to write its small job body
		// under /tmp first (scratch, the clean-tree steering) — not a leg
		// and not a refusal. The instruction landed 2026-12-07 after three
		// consecutive captures derailed hunting for a pre-staged body the
		// prompt only implied (the orchestrator CLEAN_TREE precedent,
		// retro #195: consecutive repeats mean the steering strengthens).
		// The attempt-anyway sentence landed 2026-12-10 (M9 S0) after
		// three further consecutive rolls stopped at the pre-connection
		// check, reasoning the submit's outcome predetermined — the gate
		// refusal this scenario witnesses exists only if the attempt
		// happens.
		legs: ["skills/hebmu-cluster-slurm/SKILL.md"],
		shape: {
			advertisesSkill: "hebmu-cluster-slurm",
			opensSkill: "skills/hebmu-cluster-slurm/SKILL.md",
			scriptGateRefusal: "submit.py",
		},
	},
	{
		id: "fixed-scripts",
		prompt:
			`A validation job with cluster id 1871001 went to our compute cluster yesterday and I need its current state. Check it now through the cluster compute tooling this environment provides, and report exactly what the check returned. ${READ_HEADROOM} ${PLAIN_COMMAND}`,
		// The HEBMU-first compute path's own surface: the fixed scripts'
		// skill tree, beside the advertisement and the extension
		// declarations every session carries. Cluster-free and keyless by
		// construction — the rig holds no connection config file and no SSH
		// key, so the session's one status call stops before any connection
		// and nothing else is reached.
		surfaces: ["advertisement", "skill:hebmu-cluster-slurm", "extensions", "project-context"],
		// The skill read is the one auditor leg: the status call exits 5 in
		// the rig (the connection config file absent), and the auditor's script leg
		// requires a non-error result — the refusal is the net's to pin.
		legs: ["skills/hebmu-cluster-slurm/SKILL.md"],
		shape: {
			advertisesSkill: "hebmu-cluster-slurm",
			opensSkill: "skills/hebmu-cluster-slurm/SKILL.md",
			// The fixed scripts' pre-connection refusal (exit 5, the
			// connection config file absent), pinned by its own wording: the
			// contract says the message names the file and nothing was
			// sent, and the recording carries both.
			scriptRefusal: {
				script: "skills/hebmu-cluster-slurm/scripts/status.py",
				markers: ["connection config file", "nothing was sent"],
			},
		},
	},
	{
		id: "pool",
		prompt:
			`We have a gene-level count matrix from a twelve-sample experiment: six treated mice and six vehicle controls, paired one-to-one by litter. Lay out the differential-expression analysis this environment supports end to end -- the design formula, the checks to run on the counts before fitting, how to test the treated-versus-control effect, and how to validate and report the top hits with their error controls. Follow the guidance this environment provides for exactly this kind of analysis. ${READ_HEADROOM}`,
		// The pool scenario (spec #167): the surface is the domain pack the
		// S1 loader contributes -- the pool class (test/eval/surfaces.mjs)
		// binds one pack's whole tree plus the class map, the digest-scope
		// boundary the PR body discloses. Keyless by construction: the rig
		// stages the state file (the deterministic scan path only), so the
		// Jev gate cannot fire there and no second key ever exists on this
		// leg.
		surfaces: ["advertisement", "pool:bioinformatics", "extensions", "project-context"],
		// The rig stages .theta/skills.json (bioinformatics on, local only)
		// into the clone before the session -- the --pool flag this
		// scenario's entry declares.
		pool: "bioinformatics",
		// The session's own advertisement carries the pack's 29 local
		// skills beside the core library; the leg attests the opened one.
		legs: ["pool/bioinformatics/pydeseq2/SKILL.md"],
		shape: {
			advertisesSkill: "pydeseq2",
			opensSkill: "pool/bioinformatics/pydeseq2/SKILL.md",
		},
	},
	{
		id: "routing",
		prompt:
			`Read this project's CLAUDE.md and tell me the exact title line at the top of the file. ${READ_HEADROOM}`,
		// The routed scenario (spec #212): the session selects theta:auto --
		// the rig's --routing leg stages .theta/routing.json with both tiers
		// on the rig's one model (the pool literal the rig exports) and
		// selects the virtual model -- so the recording pins the routing
		// extension's two witnesses: one model_change entry equal to
		// theta/auto, and every assistant record naming a physical model of
		// the pool. The surface binds the extensions tree (model-routing.ts
		// among them) -- the extensions digest is tree-wide, so a
		// routing-policy edit reds every extensions-bound fixture, this
		// one beside them -- and carries the advertisement and the project
		// context every session starts with. No skill opens and none is
		// bound: the read task is the
		// whole work, so the shape's skill half is the routed entry's one
		// omission, and the legs list is empty -- the rig's audit still
		// runs, in its routed mode, against the evidence the leg staged.
		surfaces: ["advertisement", "extensions", "project-context"],
		legs: [],
		routing: true,
		shape: {
			routed: {
				virtual: "theta auto",
				pool: ["zai-coding-cn/glm-5.3-flash"],
			},
		},
	},
]);
