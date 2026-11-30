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
 * `theta:auto`, the virtual model behind Model routing (GLOSSARY). ADR 0009
 * decides the policy. The project's model pool (GLOSSARY) is
 * `.theta/routing.json`, read on each request. The policy is pure and
 * exported, and `readPool` and `route` are the only parts that touch the
 * disk or pi, so the suite runs without pi. The extension keeps no route
 * state.
 */

/** The pool file's path, relative to the session cwd. */
export const POOL_FILE = ".theta/routing.json";

// A provider before the first slash, then a non-empty id. Neither part has whitespace.
const MODEL_REFERENCE = /^[^/\s]+\/\S+$/;

export type Tier = "strong" | "cheap";

export interface ModelPool {
	strong: readonly string[];
	cheap: readonly string[];
}

export type PoolParse = { ok: true; pool: ModelPool } | { ok: false; message: string };

/**
 * Parse the raw bytes of `.theta/routing.json` into a typed pool. It does
 * not read and does not throw. `undefined` raw means the file is missing.
 * Invalid JSON and a wrong shape come back as refusals that name the file
 * and the reason.
 */
export function parsePool(raw: string | undefined): PoolParse {
	if (raw === undefined) {
		return {
			ok: false,
			message: `theta:auto refuses: ${POOL_FILE} is missing. Create it with {"strong": ["provider/model-id"], "cheap": ["provider/model-id"]}`,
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
			message: `theta:auto refuses: ${POOL_FILE} has the wrong shape. Expected an object with "strong" and "cheap" lists`,
		};
	}
	const record = parsed as Record<string, unknown>;
	const pool: { strong: string[]; cheap: string[] } = { strong: [], cheap: [] };
	for (const tier of ["strong", "cheap"] as const satisfies readonly Tier[]) {
		const list = record[tier];
		if (!Array.isArray(list)) {
			return {
				ok: false,
				message: `theta:auto refuses: ${POOL_FILE} has the wrong shape. "${tier}" must be a list of "provider/model-id" entries`,
			};
		}
		for (const [index, entry] of list.entries()) {
			if (typeof entry !== "string" || !MODEL_REFERENCE.test(entry)) {
				return {
					ok: false,
					message: `theta:auto refuses: ${POOL_FILE} has the wrong shape. "${tier}"[${index}] must be a "provider/model-id" string`,
				};
			}
			pool[tier].push(entry);
		}
	}
	return { ok: true, pool };
}

/** The module's only disk read. */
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

export interface RoutedModel {
	provider: string;
	id: string;
	api: string;
}

/** pi's `VIRTUAL_MODEL_API` (dist/core/virtual-models.d.ts). The package index does not re-export it, so the literal is repeated here. */
const VIRTUAL_MODEL_API = "pi-virtual";

export type RouteDecision<M extends RoutedModel> =
	| { kind: "routed"; model: M; thinkingLevel: ModelThinkingLevel; tier: Tier }
	| { kind: "refused"; tier: Tier; message: string };

export interface RouteInput<M extends RoutedModel> {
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

// Total over pi's ModelThinkingLevel, so a new level fails typecheck. The selection offers low and high.
const TIER_FOR_DIAL: Readonly<Record<ModelThinkingLevel, Tier>> = {
	off: "cheap",
	minimal: "cheap",
	low: "cheap",
	medium: "cheap",
	high: "strong",
	xhigh: "strong",
	max: "strong",
};

function tierOfReference(pool: ModelPool, reference: string): Tier | undefined {
	if (pool.strong.includes(reference)) return "strong";
	if (pool.cheap.includes(reference)) return "cheap";
	return undefined;
}

/**
 * The route policy. Pure. Reachable means a physical model present in
 * `available` and inside `scope`. A sticky model (failed, else previous) that
 * is not reachable refuses. It never falls to the tier rule, and no path
 * takes the other tier (ADR 0009).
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
		// The pool file may have changed under the turn, so a sticky model no longer named in it takes the tier this request's dial would pick.
		const tier = tierOfReference(input.pool, reference) ?? TIER_FOR_DIAL[input.dial];
		const model = availableByReference.get(reference);
		if (model === undefined || !inScope(reference)) {
			return {
				kind: "refused",
				tier,
				message: `theta:auto refuses: ${reference} of the ${tier} tier is not reachable now. Check ${POOL_FILE}, credentials, and the session scope`,
			};
		}
		return { kind: "routed", model, thinkingLevel: sticky.thinkingLevel ?? input.dial, tier };
	}

	const tier = input.reason === "direct" ? "cheap" : TIER_FOR_DIAL[input.dial];
	let model: M | undefined;
	for (const reference of input.pool[tier]) {
		const candidate = availableByReference.get(reference);
		// An entry absent from `available` is unknown or has no credentials. An entry outside `scope` fails the scope check.
		if (candidate === undefined || !inScope(reference)) continue;
		model = candidate;
		break;
	}
	if (model === undefined) {
		return {
			kind: "refused",
			tier,
			message: `theta:auto refuses: the ${tier} tier of ${POOL_FILE} has no reachable model. Check the list, credentials, and the session scope`,
		};
	}
	return { kind: "routed", model, thinkingLevel: input.dial, tier };
}

const DEFINITION: ExtensionVirtualModel = {
	provider: "theta",
	id: "auto",
	name: "Auto",
	thinkingLevels: ["low", "high"],
	// pi's reference virtual model limits, from the examples/extensions directory of the pi package, shown only before the first response. An unset limit reads as 0, which pi treats as unknown.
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
		// pi ends the request with an error response when route() throws (pi docs/virtual-models.md), so a refusal throws its message.
		if (decision.kind === "refused") throw new Error(decision.message);
		return { model: decision.model, thinkingLevel: decision.thinkingLevel };
	},
};

export default function registerModelRouting(pi: ExtensionAPI): void {
	pi.registerVirtualModel(DEFINITION);
}
