// One escape for regex needles across the test tree — the shared-helper
// rule's own catch: the shape appeared in skills-library's wordPattern
// before the one-home guard made more callers, so it gets one home here.

export function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
