# Word the research prompt

A prompt states the intent and the check for done. The research loop supplies the stage order, so a few plain sentences beat a skill list.

## Put in

- The goal. Say what question the scientist wants answered.
- The done check. It can pass or fail. Name what counts as a negative result.
- The proof to show. Ask for a project notebook entry, a job record, a citation with retrieval id, or a plan revision.
- What they already know. A PMID, a prior notebook path, a constraint, or a discarded design.
- The real constraints. "search first", "no Execute yet", "design only", and "record keeps" each change what the agent does.

## Leave out

- The how. Say what to achieve, and leave room for a better path.
- A list of skills or stages. A hand-written order drops or reorders steps the orchestrator keeps. Name a skill only to override one choice.
- A preferred mechanism story, until the agent restates the observation. A stated guess narrows Search and Hypothesize.

## Load context first

- For a noisy ask, have the agent restate the research question in the scientist's terms before searching.
- To resume, read `.theta/notebook.jsonl` before starting a new Search.
- Before Execute, the plan object and plan-review approval must exist for the current plan revision.

## Follow up short

- "do it", "continue", and "keep going until done" are whole prompts once the session holds the task.
- Start with "new task" when the subject changes.
