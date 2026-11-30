import { readFileSync } from "node:fs";
import path from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
	ExtensionVirtualModel,
	ModelRoute,
	ModelRouteReason,
	ModelRouteRequest,
} from "@earendil-works/pi-coding-agent";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";

/**
 * Model routing (GLOSSARY) — the `theta:auto` virtual model on pi's
 * virtual-model hook (ADR 0009, issue #211). The researcher selects
 * `theta:auto` like any other model; the thinking level is the tier dial,
 * `high` for the strong tier and `low` for the cheap tier of the project's
 * model pool (GLOSSARY), `.theta/routing.json`. Routing is opt-in: nothing
 * routes until the selection happens. The pool has no built-in defaults —
 * a missing file, invalid JSON or a wrong shape refuses and names the
 * file, and an empty list means that tier refuses. Refuse, never
 * substitute: a tier with no reachable model ends the request instead of
 * falling to the other tier. A continuation stays on the model that
 * handled the turn and a retry stays on the model that failed. The dial
 * passes through as the physical model's thinking level; pi clamps it.
 *
 * The shape is one pure policy (`selectRoute` and its named exports) plus
 * a thin edge: the pool file read and the catalog lookup live in the
 * route adapter below, so the tests import the policy without pi. This
 * strike keeps no route state — the dial and the transcript carry
 * everything.
 */

/** The project's routing configuration, parsed once per request at the file boundary. */
export const POOL_FILE = ".theta/routing.json";

/** The two tiers of the model pool. Order inside a tier is the preference. */
export type Tier = "strong" | "cheap";

/** The typed pool: both keys required; a list may be empty (that tier refuses). */
export interface ModelPool {
	strong: readonly string[];
	cheap: readonly string[];
}

/** The file boundary's verdict: a typed pool, or a refusal naming the file and the reason. */
export type PoolParse = { ok: true; pool: ModelPool } | { ok: false; message: string };

/**
 * Parse the raw bytes of `.theta/routing.json` into a typed pool. Pure:
 * no read, no throw. `undefined` raw means the file is missing. Invalid
 * JSON and a wrong shape come back as refusals that name the file and the
 * reason.
 */
export function parsePool(raw: string | undefined): PoolParse {
	if (raw === undefined) {
		return {
			ok: false,
			message: `theta:auto refuses: ${POOL_FILE} is missing — create it with {"strong": ["provider/model-id"], "cheap": ["provider/model-id"]}`,
		};
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		return {
			ok: false,
			message: `theta:auto refuses: ${POOL_FILE} is not valid JSON (${error instanceof Error ? error.message : String(error)})`,
		};
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return {
			ok: false,
			message: `theta:auto refuses: ${POOL_FILE} has the wrong shape — expected an object with "strong" and "cheap" lists`,
		};
	}
	const record = parsed as Record<string, unknown>;
	const pool: { strong: string[]; cheap: string[] } = { strong: [], cheap: [] };
	for (const tier of ["strong", "cheap"] as const satisfies readonly Tier[]) {
		const list = record[tier];
		if (!Array.isArray(list)) {
			return {
				ok: false,
				message: `theta:auto refuses: ${POOL_FILE} has the wrong shape — "${tier}" must be a list of "provider/model-id" entries`,
			};
		}
		for (const [index, entry] of list.entries()) {
			if (typeof entry !== "string" || !entry.includes("/")) {
				return {
					ok: false,
					message: `theta:auto refuses: ${POOL_FILE} has the wrong shape — "${tier}"[${index}] is ${JSON.stringify(entry ?? null)}, expected a "provider/model-id" string`,
				};
			}
			pool[tier].push(entry);
		}
	}
	return { ok: true, pool };
}

/** Read and parse the project's pool file. The one place this module touches the disk. */
export function readPool(dir: string): PoolParse {
	let raw: string | undefined;
	try {
		raw = readFileSync(path.join(dir, POOL_FILE), "utf8");
	} catch (error) {
		if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT") {
			return parsePool(undefined);
		}
		return {
			ok: false,
			message: `theta:auto refuses: ${POOL_FILE} could not be read (${error instanceof Error ? error.message : String(error)})`,
		};
	}
	return parsePool(raw);
}

/** The model surface the policy reads: provider, id, and the API id that marks a virtual model. */
export interface RoutedModel {
	provider: string;
	id: string;
	api: string;
}

/**
 * pi's virtual-model API id (`VIRTUAL_MODEL_API`, pi's
 * dist/core/virtual-models.d.ts line 16). The installed package's index
 * does not re-export the constant, so the literal lives here once. A
 * route is never a virtual model.
 */
const VIRTUAL_MODEL_API = "pi-virtual";

/** One request's verdict: routed to a physical model and a thinking level, or a refusal naming the tier. */
export type RouteDecision<M extends RoutedModel> =
	| { kind: "routed"; model: M; thinkingLevel: ModelThinkingLevel; tier: Tier }
	| { kind: "refused"; tier: Tier; message: string };

/** The policy's input — everything decided before it runs; no I/O, no pi. */
export interface RouteInput<M extends RoutedModel> {
	/** The selected thinking level: the tier dial. */
	dial: ModelThinkingLevel;
	reason: ModelRouteReason;
	previous?: { model: M; thinkingLevel?: ModelThinkingLevel };
	failed?: { model: M; thinkingLevel?: ModelThinkingLevel };
	pool: ModelPool;
	/** The credentialed catalog (ctx.modelRegistry.getAvailable()). */
	available: readonly M[];
	/** The session scope's models, or undefined when no scoping is configured. */
	scope?: readonly RoutedModel[];
}

/** The dial's tier table — one lookup, not branches: high to strong, low to cheap. */
const TIER_FOR_DIAL: Readonly<Record<ModelThinkingLevel, Tier>> = {
	off: "cheap",
	minimal: "cheap",
	low: "cheap",
	medium: "cheap",
	high: "strong",
	xhigh: "strong",
	max: "strong",
};

/**
 * The tier a dial names. The selection offers exactly low and high; the
 * other rows are the table's own completion, and `direct` ignores the
 * dial entirely (it always takes the cheap tier).
 */
export function tierForDial(dial: ModelThinkingLevel): Tier {
	return TIER_FOR_DIAL[dial] ?? "cheap";
}

/** The tier whose list names the model, or undefined when the pool does not name it. */
function tierOfReference(pool: ModelPool, reference: string): Tier | undefined {
	if (pool.strong.includes(reference)) return "strong";
	if (pool.cheap.includes(reference)) return "cheap";
	return undefined;
}

/**
 * The route policy. Pure: never throws, never reads, never calls pi.
 * Continuation and retry stay on the sticky model (failed, else
 * previous) at its thinking level; direct takes the first reachable model
 * of the cheap tier; a user request takes the first reachable model of
 * the tier the dial names. Reachable means: a physical model with
 * credentials (present in `available`) and inside the session scope. A
 * sticky model that is not reachable refuses — it never falls through to
 * the tier rule — and a tier with no reachable model refuses naming the
 * tier and the pool file. The policy never routes to the other tier on
 * its own.
 */
export function selectRoute<M extends RoutedModel>(input: RouteInput<M>): RouteDecision<M> {
	const availableByReference = new Map(
		input.available
			.filter((candidate) => candidate.api !== VIRTUAL_MODEL_API)
			.map((candidate) => [`${candidate.provider}/${candidate.id}`, candidate]),
	);
	const scopeReferences =
		input.scope === undefined || input.scope.length === 0
			? undefined
			: new Set(input.scope.map((candidate) => `${candidate.provider}/${candidate.id}`));
	const inScope = (reference: string): boolean => scopeReferences === undefined || scopeReferences.has(reference);

	const sticky = input.failed ?? input.previous;
	if ((input.reason === "continuation" || input.reason === "retry") && sticky !== undefined) {
		const reference = `${sticky.model.provider}/${sticky.model.id}`;
		// The sticky model's tier: the tier the pool names it in, else the tier
		// this request's dial would pick (the pool file may have changed under
		// the turn).
		const tier = tierOfReference(input.pool, reference) ?? tierForDial(input.dial);
		const model = availableByReference.get(reference);
		if (model === undefined || !inScope(reference)) {
			return {
				kind: "refused",
				tier,
				message: `theta:auto refuses: ${reference} of the ${tier} tier is not reachable now — check ${POOL_FILE}, credentials, and the session scope`,
			};
		}
		return { kind: "routed", model, thinkingLevel: sticky.thinkingLevel ?? input.dial, tier };
	}

	const tier = input.reason === "direct" ? "cheap" : tierForDial(input.dial);
	let model: M | undefined;
	for (const reference of input.pool[tier]) {
		const candidate = availableByReference.get(reference);
		// Skip one candidate at a time: an unknown id or a model without
		// credentials is absent from `available`; a model out of scope fails
		// the scope check. Neither ever throws, and neither falls to the
		// other tier.
		if (candidate === undefined || !inScope(reference)) continue;
		model = candidate;
		break;
	}
	if (model === undefined) {
		return {
			kind: "refused",
			tier,
			message: `theta:auto refuses: the ${tier} tier of ${POOL_FILE} has no reachable model — check the list, credentials, and the session scope`,
		};
	}
	return { kind: "routed", model, thinkingLevel: input.dial, tier };
}

const DEFINITION: ExtensionVirtualModel = {
	provider: "theta",
	id: "auto",
	name: "Auto",
	thinkingLevels: ["low", "high"],
	// Shown before the first response; afterwards pi uses the limits of the
	// routed physical model (pi defaults an unset limit to 0, which reads
	// as unknown on the desktop meter).
	contextWindow: 272_000,
	maxTokens: 128_000,
	async route(request: ModelRouteRequest, ctx: ExtensionContext): Promise<ModelRoute> {
		const parsed = readPool(ctx.cwd);
		if (!parsed.ok) throw new Error(parsed.message);
		const decision = selectRoute({
			dial: request.thinkingLevel,
			reason: request.reason,
			previous: request.previous,
			failed: request.failed,
			pool: parsed.pool,
			available: ctx.modelRegistry.getAvailable(),
			scope: ctx.scopedModels.length > 0 ? ctx.scopedModels.map((scoped) => scoped.model) : undefined,
		});
		// pi surfaces a thrown route as the request's error response
		// (pi's docs/virtual-models.md: "If route() throws ... the request
		// ends with an error response"), so a refusal throws its message.
		if (decision.kind === "refused") throw new Error(decision.message);
		return { model: decision.model, thinkingLevel: decision.thinkingLevel };
	},
};

/** Register `theta:auto` on pi's virtual-model hook. No route state in this strike. */
export default function registerModelRouting(pi: ExtensionAPI): void {
	pi.registerVirtualModel(DEFINITION);
}
