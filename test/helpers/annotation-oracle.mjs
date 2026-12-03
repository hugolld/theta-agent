// The annotation oracle — the one test-side copy of the gateway's tool
// annotations (spec #120). The source of truth is theta-compute's
// server.py tool_policies registry (spec #116; the gateway's home is
// hugolld/theta-compute since #218); every fact here is pinned against
// the live wire by the registry-boot fold in the gateway's own
// repository, and the theta-side consumers read the rows without a
// mirror of their own: the submit gate's TOOL_INFOS stub (whose pin
// test then holds the literal CONFIRM_SET to the rows), and the prose
// agreement check in test/skills-library.test.mjs — the skill and
// glossary name-claims follow the rows too (spec #122). "Annotation
// oracle" is test-infra vocabulary —
// this module's own word, deliberately not a GLOSSARY headword.
//
// Each row holds the wire's camelCase bits with every hint explicit: the
// wire itself omits bits the server leaves unset (mcp_types serializes
// annotations exclude_none), so a consumer comparing raw wire bytes reads
// absence as the MCP default — false for readOnly and destructive, true for
// openWorld — while a consumer wanting the declared facts reads them here.
// registryGated marks the typed tools that register only when a template
// registry is configured: the baseline seven-tool boot cannot wire-pin
// those rows by construction — the registry-boot fold does.
//
// Relocated verbatim from test/fixtures/gateway/annotations.mjs at spec
// #222 (the frozen mirror went away; #218 moved the tree to
// hugolld/theta-compute). It keeps a helpers home, imports nothing, and
// no consumer of plain annotation facts inherits an import-time side
// effect. Spec #221 retires the consumers; that strike deletes this
// file with them.

export const GATEWAY_ANNOTATIONS = [
	{ name: "list_environments", registryGated: false, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
	{ name: "job_status", registryGated: false, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
	{ name: "stage_files", registryGated: false, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
	{ name: "submit_job", registryGated: false, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } },
	{ name: "job_logs", registryGated: false, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
	{ name: "cancel_job", registryGated: false, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } },
	{ name: "fetch_artifacts", registryGated: false, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } },
	{ name: "run_alphafold3", registryGated: true, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } },
];
