import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createJiti } from "jiti";
import { tempDir } from "./helpers/temp-dir.mjs";

// The model-routing policy (ADR 0009, issue #211): the pure tier policy of
// `theta:auto`, plus the thin edge that reads `.theta/routing.json` and
// registers the virtual model on pi. The suite drives the policy directly
// (no pi) and the factory through a fake pi object, against a fake
// catalog — no network, no keyed call, routing adds no classify call.
const jiti = createJiti(import.meta.url);
const {
	POOL_FILE,
	parsePool,
	readPool,
	selectRoute,
	tierForDial,
	default: registerModelRouting,
} = (await jiti.import("../extensions/model-routing.ts")) as {
	POOL_FILE: string;
	parsePool: (raw: string | undefined) => PoolParseResult;
	readPool: (dir: string) => PoolParseResult;
	selectRoute: (input: RouteInput) => Decision;
	tierForDial: (dial: string) => string;
	default: (pi: PiShape) => void;
};

interface FakeModel {
	provider: string;
	id: string;
	api: string;
}
interface PoolParseResult {
	ok: boolean;
	pool?: { strong: readonly string[]; cheap: readonly string[] };
	message?: string;
}
interface Decision {
	kind: "routed" | "refused";
	model?: FakeModel;
	thinkingLevel?: string;
	tier: string;
	message?: string;
}
interface RouteInput {
	dial: string;
	reason: string;
	previous?: { model: FakeModel; thinkingLevel?: string };
	failed?: { model: FakeModel; thinkingLevel?: string };
	pool: { strong: readonly string[]; cheap: readonly string[] };
	available: readonly FakeModel[];
	scope?: readonly FakeModel[];
}
interface RequestShape {
	thinkingLevel: string;
	reason: string;
	previous?: { model: FakeModel; thinkingLevel?: string };
	failed?: { model: FakeModel; thinkingLevel?: string };
}
interface CtxShape {
	cwd: string;
	modelRegistry: { getAvailable: () => readonly FakeModel[] };
	scopedModels: readonly { model: FakeModel }[];
}
interface RegistrationShape {
	provider: string;
	id: string;
	name: string;
	thinkingLevels: readonly string[];
	contextWindow: number;
	maxTokens: number;
	route: (request: RequestShape, ctx: CtxShape) => Promise<{ model: FakeModel; thinkingLevel: string }>;
}
interface PiShape {
	registerVirtualModel: (definition: RegistrationShape) => void;
}

function model(provider: string, id: string, api = "openai-completions"): FakeModel {
	return { provider, id, api };
}

function writePool(dir: string, pool: { strong: string[]; cheap: string[] }): void {
	mkdirSync(path.join(dir, ".theta"), { recursive: true });
	writeFileSync(path.join(dir, POOL_FILE), JSON.stringify(pool));
}

/** Capture the registration the factory makes, so the suite can drive its route at the edge. */
function capturedRegistration(): RegistrationShape {
	const registered: RegistrationShape[] = [];
	const fakePi: PiShape = { registerVirtualModel: (definition) => registered.push(definition) };
	registerModelRouting(fakePi);
	assert.equal(registered.length, 1, "the factory registers exactly one virtual model");
	return registered[0];
}

function fakeCtx(cwd: string, available: readonly FakeModel[], scopedModels: readonly FakeModel[]): CtxShape {
	return {
		cwd,
		modelRegistry: { getAvailable: () => available },
		scopedModels: scopedModels.map((scoped) => ({ model: scoped })),
	};
}

// ---------------------------------------------------------------------------
// Box 1 — pool parsing at the file boundary.
// ---------------------------------------------------------------------------

test("pool parsing: a valid file gives a typed pool", () => {
	const parsed = parsePool('{"strong": ["a/one", "b/two"], "cheap": ["c/three"]}');
	assert.equal(parsed.ok, true);
	assert.deepEqual(parsed.pool, { strong: ["a/one", "b/two"], cheap: ["c/three"] });
});

test("pool parsing: a missing file refuses and names .theta/routing.json", (t) => {
	const parsed = parsePool(undefined);
	assert.equal(parsed.ok, false);
	assert.ok(parsed.message?.includes(POOL_FILE), `the refusal names the file: ${parsed.message}`);
	const read = readPool(tempDir(t, "routing-missing-"));
	assert.equal(read.ok, false);
	assert.ok(read.message?.includes(POOL_FILE), `the read refusal names the file: ${read.message}`);
});

test("pool parsing: invalid JSON and a wrong shape refuse with the file and the reason", () => {
	const invalid = parsePool("{not json");
	assert.equal(invalid.ok, false);
	assert.ok(invalid.message?.includes(POOL_FILE), `the refusal names the file: ${invalid.message}`);
	assert.match(invalid.message ?? "", /not valid JSON/, "the invalid-JSON refusal names the reason");

	const wrongShapes = [
		'{"cheap": ["c/three"]}',
		'{"strong": "a/one", "cheap": ["c/three"]}',
		'{"strong": ["no-slash"], "cheap": ["c/three"]}',
		'{"strong": ["a/one", 7], "cheap": ["c/three"]}',
		'["a/one"]',
	];
	for (const shape of wrongShapes) {
		const parsed = parsePool(shape);
		assert.equal(parsed.ok, false, `the wrong shape refuses: ${shape}`);
		assert.ok(parsed.message?.includes(POOL_FILE), `the refusal names the file: ${parsed.message}`);
		assert.match(
			parsed.message ?? "",
			/wrong shape|must be a list|expected a "provider\/model-id" string/,
			`the refusal names the reason: ${parsed.message}`,
		);
	}
});

// ---------------------------------------------------------------------------
// Box 2 — the route table on a fake registry.
// ---------------------------------------------------------------------------

const STRONG = model("prov", "strong-0");
const STRONG_BACKUP = model("prov", "strong-1");
const CHEAP = model("prov", "cheap-0");
const CHEAP_BACKUP = model("prov", "cheap-1");
const POOL = {
	strong: ["prov/strong-0", "prov/strong-1"],
	cheap: ["prov/cheap-0", "prov/cheap-1"],
};
const AVAILABLE = [STRONG, STRONG_BACKUP, CHEAP, CHEAP_BACKUP];

test("the dial routes user requests: high to the strong tier, low to the cheap tier", () => {
	const high = selectRoute({ dial: "high", reason: "user", pool: POOL, available: AVAILABLE });
	assert.deepEqual(
		{ kind: high.kind, model: high.model, thinkingLevel: high.thinkingLevel, tier: high.tier },
		{ kind: "routed", model: STRONG, thinkingLevel: "high", tier: "strong" },
	);
	const low = selectRoute({ dial: "low", reason: "user", pool: POOL, available: AVAILABLE });
	assert.deepEqual(
		{ kind: low.kind, model: low.model, thinkingLevel: low.thinkingLevel, tier: low.tier },
		{ kind: "routed", model: CHEAP, thinkingLevel: "low", tier: "cheap" },
	);
	assert.equal(tierForDial("high"), "strong");
	assert.equal(tierForDial("low"), "cheap");
});

test("a continuation stays on the model that handled the turn; a retry stays on the model that failed", () => {
	const continuation = selectRoute({
		dial: "low",
		reason: "continuation",
		previous: { model: STRONG_BACKUP, thinkingLevel: "high" },
		pool: POOL,
		available: AVAILABLE,
	});
	assert.equal(continuation.kind, "routed");
	assert.equal(continuation.model, STRONG_BACKUP, "the continuation keeps the turn's model");
	assert.equal(continuation.thinkingLevel, "high", "the continuation keeps the turn's dial");

	const retry = selectRoute({
		dial: "high",
		reason: "retry",
		previous: { model: STRONG, thinkingLevel: "high" },
		failed: { model: CHEAP_BACKUP, thinkingLevel: "low" },
		pool: POOL,
		available: AVAILABLE,
	});
	assert.equal(retry.kind, "routed");
	assert.equal(retry.model, CHEAP_BACKUP, "the retry stays on the failed model");
	assert.equal(retry.thinkingLevel, "low", "the retry keeps the failed request's dial");
});

test("direct requests go to the first reachable model of the cheap tier", () => {
	const direct = selectRoute({ dial: "high", reason: "direct", pool: POOL, available: AVAILABLE });
	assert.deepEqual(
		{ model: direct.model, thinkingLevel: direct.thinkingLevel, tier: direct.tier },
		{ model: CHEAP, thinkingLevel: "high", tier: "cheap" },
		"direct ignores the dial's tier and takes the cheap tier at the selected dial",
	);
});

// ---------------------------------------------------------------------------
// Box 3 — unreachable candidates are skipped one by one.
// ---------------------------------------------------------------------------

test("unreachable candidates are skipped one by one: unknown id, no credentials, out of scope", () => {
	// An unknown id first, then a model absent from the credentialed set,
	// then one the session scope excludes — each skipped singly, landing on
	// the first reachable candidate.
	const scopedOut = model("prov", "scoped-out");
	const pool = { strong: ["prov/ghost", "prov/no-creds", "prov/scoped-out", "prov/strong-0"], cheap: ["prov/cheap-0"] };
	const decision = selectRoute({
		dial: "high",
		reason: "user",
		pool,
		available: [STRONG, scopedOut, CHEAP],
		scope: [STRONG, CHEAP], // scoped-out is cataloged and credentialed but outside the scope
	});
	assert.equal(decision.kind, "routed");
	assert.equal(decision.model, STRONG, "every unreachable candidate ahead of it was skipped, one by one");
});

// ---------------------------------------------------------------------------
// Box 4 — the session scope is binding.
// ---------------------------------------------------------------------------

test("with a session scope set, no route ever leaves it", () => {
	// The strong tier's first preference is reachable but out of scope: the
	// route stays inside the scope and takes the second preference.
	const decision = selectRoute({
		dial: "high",
		reason: "user",
		pool: POOL,
		available: AVAILABLE,
		scope: [STRONG_BACKUP, CHEAP],
	});
	assert.equal(decision.kind, "routed");
	assert.equal(decision.model, STRONG_BACKUP);

	// A scope that excludes a whole tier refuses that tier; it never
	// substitutes the other tier.
	const refused = selectRoute({
		dial: "low",
		reason: "user",
		pool: POOL,
		available: AVAILABLE,
		scope: [STRONG, STRONG_BACKUP],
	});
	assert.equal(refused.kind, "refused");
	assert.equal(refused.tier, "cheap");
	assert.ok(refused.message?.includes(POOL_FILE), `the refusal names the file: ${refused.message}`);
});

// ---------------------------------------------------------------------------
// Box 5 — an empty tier refuses with the tier and the file.
// ---------------------------------------------------------------------------

test("an empty tier refuses with the tier and the file in the message", () => {
	const refused = selectRoute({
		dial: "high",
		reason: "user",
		pool: { strong: [], cheap: ["prov/cheap-0"] },
		available: AVAILABLE,
	});
	assert.equal(refused.kind, "refused");
	assert.equal(refused.tier, "strong");
	assert.ok(refused.message?.includes("strong"), `the refusal names the tier: ${refused.message}`);
	assert.ok(refused.message?.includes(POOL_FILE), `the refusal names the file: ${refused.message}`);
});

// ---------------------------------------------------------------------------
// Box 6 — never a virtual model; one unreachable candidate never throws.
// ---------------------------------------------------------------------------

test("the route is never a virtual model, and one unreachable candidate never throws", () => {
	const virtual = model("theta", "auto", "pi-virtual");
	const decision = selectRoute({
		dial: "high",
		reason: "user",
		pool: { strong: ["theta/auto", "prov/strong-0"], cheap: ["theta/auto"] },
		available: [virtual, STRONG],
	});
	assert.equal(decision.kind, "routed");
	assert.equal(decision.model, STRONG, "the virtual catalog entry is skipped, not routed to");

	const direct = selectRoute({
		dial: "high",
		reason: "direct",
		pool: { strong: [], cheap: ["theta/auto"] },
		available: [virtual],
	});
	assert.equal(direct.kind, "refused", "a tier naming only the virtual model refuses");
	assert.equal(direct.tier, "cheap");

	// Every input shape stays a decision — the policy never throws.
	const degenerate: RouteInput = {
		dial: "off",
		reason: "continuation",
		pool: { strong: [], cheap: [] },
		available: [],
		scope: [],
	};
	assert.equal(selectRoute(degenerate).kind, "refused");
});

// ---------------------------------------------------------------------------
// The owner's under-specified call — a sticky model that is no longer
// routable refuses, naming its tier and the file; it never falls through
// to the tier rule.
// ---------------------------------------------------------------------------

test("a sticky model that is no longer routable refuses instead of falling to the tier rule", () => {
	const lostCredentials = selectRoute({
		dial: "high",
		reason: "continuation",
		previous: { model: STRONG_BACKUP, thinkingLevel: "high" },
		pool: POOL,
		available: [STRONG, CHEAP, CHEAP_BACKUP], // STRONG_BACKUP lost its credentials
	});
	assert.equal(lostCredentials.kind, "refused");
	assert.equal(lostCredentials.tier, "strong");
	assert.ok(lostCredentials.message?.includes("prov/strong-1"), `the refusal names the sticky model: ${lostCredentials.message}`);
	assert.ok(lostCredentials.message?.includes(POOL_FILE));

	const leftScope = selectRoute({
		dial: "low",
		reason: "retry",
		failed: { model: CHEAP_BACKUP, thinkingLevel: "low" },
		pool: POOL,
		available: AVAILABLE,
		scope: [STRONG, CHEAP], // CHEAP_BACKUP left the scope
	});
	assert.equal(leftScope.kind, "refused");
	assert.equal(leftScope.tier, "cheap");
});

// ---------------------------------------------------------------------------
// Box 7 — determinism.
// ---------------------------------------------------------------------------

test("determinism: shuffled candidate orders and shuffled registry orders give the same routes", () => {
	// The strong tier lists three unreachable candidates around one
	// reachable one: every shuffle of the candidate order must land on the
	// same model, and every shuffle of the registry's order must too.
	const ghosts = ["prov/ghost-a", "prov/ghost-b", "prov/ghost-c"];
	const pool = { strong: [...ghosts, "prov/strong-0"], cheap: ["prov/cheap-0"] };
	const byReference = new Map(AVAILABLE.map((entry) => [`${entry.provider}/${entry.id}` as const, entry]));
	const shuffled = (entries: readonly string[], seed: number): string[] => {
		const copy = [...entries];
		for (let i = copy.length - 1; i > 0; i -= 1) {
			const j = Math.abs((seed * 48271 + i * 7919) % (i + 1));
			[copy[i], copy[j]] = [copy[j], copy[i]];
		}
		return copy;
	};
	const routes = new Set<string>();
	for (let seed = 1; seed <= 40; seed += 1) {
		const candidates = shuffled(pool.strong, seed);
		const registry = shuffled([...byReference.keys()], seed).map((reference) => byReference.get(reference));
		const decision = selectRoute({
			dial: "high",
			reason: "user",
			pool: { strong: candidates, cheap: pool.cheap },
			available: registry.filter((entry) => entry !== undefined),
		});
		assert.equal(decision.kind, "routed");
		routes.add(`${decision.model?.provider}/${decision.model?.id}`);
	}
	assert.deepEqual([...routes], ["prov/strong-0"], "every shuffled order routes to the same model");
});

// ---------------------------------------------------------------------------
// Box 8 — the perf probe: p95 of 1,000 route() wall times, pool file read
// included, against a 200-model fake registry. Fail above 25 ms.
// ---------------------------------------------------------------------------

test("perf: p95 of 1,000 route() wall times with a 200-model registry, pool file read included, stays under 25 ms", async (t) => {
	const dir = tempDir(t, "routing-perf-");
	writePool(dir, { strong: ["prov/strong-0"], cheap: ["prov/cheap-0"] });
	const registry: FakeModel[] = Array.from({ length: 200 }, (_, index) => model("prov", `m-${index}`));
	registry.push(STRONG, CHEAP);
	const registration = capturedRegistration();
	const ctx = fakeCtx(dir, registry, []);
	const request: RequestShape = { thinkingLevel: "high", reason: "user" };
	const samples: number[] = [];
	for (let index = 0; index < 1000; index += 1) {
		const started = process.hrtime.bigint();
		const routed = await registration.route(request, ctx);
		samples.push(Number(process.hrtime.bigint() - started) / 1e6);
		assert.equal(routed.model.id, "strong-0");
	}
	samples.sort((a, b) => a - b);
	const p95 = samples[Math.ceil(0.95 * samples.length) - 1];
	assert.ok(
		p95 <= 25,
		`the route p95 must stay under 25 ms with the pool file read included (measured p95: ${p95.toFixed(3)} ms over ${samples.length} calls)`,
	);
});

// ---------------------------------------------------------------------------
// The edge: the factory's registration and its route adapter.
// ---------------------------------------------------------------------------

test("the factory registers theta:auto with the dial's two tiers and pi's reference limits", () => {
	const registration = capturedRegistration();
	assert.deepEqual(
		{
			provider: registration.provider,
			id: registration.id,
			name: registration.name,
			thinkingLevels: registration.thinkingLevels,
			contextWindow: registration.contextWindow,
			maxTokens: registration.maxTokens,
		},
		{
			provider: "theta",
			id: "auto",
			name: "Auto",
			thinkingLevels: ["low", "high"],
			contextWindow: 272_000,
			maxTokens: 128_000,
		},
	);
});

test("the factory's route reads the pool at the edge, routes, and throws a refusal naming the tier and the file", async (t) => {
	const registration = capturedRegistration();

	// A routed request: the pool file is read from the session cwd.
	const dir = tempDir(t, "routing-edge-");
	writePool(dir, { strong: ["prov/strong-0"], cheap: ["prov/cheap-0"] });
	const routed = await registration.route({ thinkingLevel: "low", reason: "user" }, fakeCtx(dir, AVAILABLE, []));
	assert.deepEqual(routed, { model: CHEAP, thinkingLevel: "low" });

	// A refusal: the tier's only candidate is unreachable — the request
	// ends with the error naming the tier and the file.
	const ghostDir = tempDir(t, "routing-ghost-");
	writePool(ghostDir, { strong: ["prov/ghost"], cheap: ["prov/cheap-0"] });
	await assert.rejects(
		registration.route({ thinkingLevel: "high", reason: "user" }, fakeCtx(ghostDir, AVAILABLE, [])),
		(error: Error): boolean => {
			assert.match(error.message, /strong tier/);
			assert.match(error.message, /routing\.json/);
			return true;
		},
	);

	// A missing pool file refuses through the same edge.
	const emptyDir = tempDir(t, "routing-empty-");
	await assert.rejects(
		registration.route({ thinkingLevel: "high", reason: "user" }, fakeCtx(emptyDir, AVAILABLE, [])),
		/routing\.json/,
	);
});
