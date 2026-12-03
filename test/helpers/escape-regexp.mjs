// One escape for regex needles across the test tree — the shared-helper
// rule's own catch: the shape appeared in skills-library's wordPattern
// and the since-retired submit gate's matcher before the one-home guard
// made the third caller, so it gets one home here.

export function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
