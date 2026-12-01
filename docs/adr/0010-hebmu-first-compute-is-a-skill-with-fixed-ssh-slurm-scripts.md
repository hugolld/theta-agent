# 0010 — HEBMU-first compute is a skill with fixed SSH/Slurm scripts

- **Status**: accepted (2026-12-01)
- **Context**: M4 shipped compute as the compute gateway (ADR 0004). It is the only compute path today. It needs a FastMCP server in `gateway/`, the gateway skill, the MCP submit gate, and a README setup with a login-node server, an MCP registration, a port-forward, and a bearer token. ADR 0004 rejected scripts over SSH for three reasons: a stateless script cannot hold a job across a session, an SSH session leaves no audit line, and the shape pushes bearer-token handling into per-call script code.
  On 2026-12-01 the owner recorded a new decision in `HANDOFF.md` (#216). The HEBMU-first compute surface becomes a skill with fixed scripts over SSH and Slurm, the connector shape of ADR 0002, and not free-form SSH from the model. The gateway path stays valid for an MCP-bearing deployment, but it is the wrong default for the HEBMU-first audience: researchers who already SSH to the cluster and submit with Slurm, and who should not need a standing MCP gateway, a port-forward, or a bearer token to run jobs through Theta.
- **Decision**: The **HEBMU-first compute path** (GLOSSARY) is Theta's default compute route from spec #221 on. Spec #220 builds the path.
  Spec #220 ships the `hebmu-cluster-slurm` skill, which carries the compute doctrine, with five **fixed scripts** (GLOSSARY): stage, submit, status, fetch, and cancel, one per operation. Each script owns its SSH and Slurm argv, and no shell sits between the script and SSH.
  Spec #220 ships the **script gate** (GLOSSARY), one gate-framework instance on the `tool_call` event for bash. It confirms the `submit` and `cancel` scripts before they run. The stage, status, and fetch scripts run ungated.
  The path answers the three reasons of ADR 0004. One, jobs live in Slurm, and the job record in the project notebook is the handle that a later session resumes from.
  Two, the audit line. The owner settled the text of this answer, and ADR 0010 carries it verbatim:
  For HEBMU-first runs, the record of a compute action is the job record in the project notebook and the scheduler's own accounting on the cluster. The path has no per-call audit line, no server-held submit capability, and no submit ceiling. A deployment that requires the audit trail runs the compute gateway.
  Three, the path rides the SSH identity of the researcher, and no token reaches a fixed script.
  The path has no server-side controls. It gives up the gateway's path sandbox, its submit capability (ADR 0006), and its submit ceiling. The fixed scripts keep the directive allow-list of the command guard, with its ceilings, in the researcher's checkout.
  Issue #145 rejected its option C, a cloud SDK called from a skill with no gateway, on the reasons of ADR 0004. That rejection holds only for deployments that require the audit trail.
  The compute gateway remains for a deployment that needs it. Spec #218 moves it to the repository `hugolld/theta-compute`, and from spec #221 on it is the optional path. ADR 0004 stays in force for deployments that run the gateway.
  The owner settled more points on 2026-12-01, and #217 holds them. P1 is the confirm, the script gate above. D3 is that spec #221 removes the gateway skill and the MCP submit gate from `theta-agent`. P3 is the job record's `gateway` field, which carries a backend name. P1 and P3 are recommendations, and spec #220 confirms each by prototype.
  P1 has one limit. A session can hand-write its own SSH command, and the script gate binds only the fixed scripts that spec #220 ships. ADR 0004 records a like limit for the submit gate. That gate binds only the calls that pass through pi's tool-call pipeline.

## Considered options

- **Keep the gateway as the only compute path.** The owner judged that path the wrong default for the HEBMU-first audience, for the reason in the Context. Rejected.
- **Free-form SSH from bash, with no fixed scripts.** The model would shape commands, the directive allow-list with its ceilings would be lost, and no confirm can match. Rejected.
- **pi tool registration over the fixed scripts.** The connector shape of ADR 0002 is a skill with scripts, and no tool registration sits in it. A `registerTool` facade over the scripts would also be a second surface for the same calls, the reason of ADR 0004. Rejected.
- **Two other shapes for the confirm (P1).** The owner settled P1 for the script gate. An argument on the submit script that restates the run name is text that the model writes with the command, so no researcher answers it. A file in the home directory that grants the capability is within the reach of the session, so it stops nothing that the session does itself. Rejected. The script gate matches the script paths in the command text, and spec #220 confirms that match by prototype.
- **Rewrite the gateway skill in place (D2).** The gateway skill must stay whole until spec #221 removes it, and spec #220 only adds. The new skill takes the name `hebmu-cluster-slurm`. `theta-compute` stays the name of the gateway and of its repository, and `theta_compute` stays the name of its Python package. Rejected.
- **Keep both compute skills (D3).** Two compute skills would be advertised in every session, and the model would choose between them. Rejected.

## Consequences

- The chain lands in five strikes, the children of #217: S (#218), A (#219, this ADR and its headwords), M (#220), R (#221), and D (#222). M and R each pay one eval-capture round, because each edits bound files. This ADR edits none.
- ADR 0004 stays in force for deployments that run the gateway. Its Status line names ADR 0010.
- The default path has no server-side enforcement once spec #221 lands. The allow-list of each fixed script sits in the researcher's checkout, the confirm is the one stop before a submit, and Slurm's own limits bound the job. The path accepts that loss to spare the researcher a server, a registration, a port-forward, and a token.
- The job record keeps its shape. The fixed scripts emit the same job record JSON with `gateway` set to a backend name, so the job-record checks in `skills/theta-notebook/scripts/notebook.py` and `scripts/audit-dogfood.mjs` do not change (P3).
- No survey covered what `theta-desktop` holds that depends on the MCP path. That work needs its own spec and a new owner decision for MCP.
