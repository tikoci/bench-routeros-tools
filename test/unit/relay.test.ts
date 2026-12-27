import { afterAll, expect, test } from "bun:test";
import { Relay, type Upstream } from "../../bench/relay.ts";

const received: { path: string; authorization: string | null; key: string | null; body: string }[] = [];
let status = 200;
const model = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
	received.push({ path: new URL(request.url).pathname, authorization: request.headers.get("authorization"), key: request.headers.get("x-api-key"), body: await request.text() });
	return new Response("answer", { status, headers: { used: "0.5" } });
} });
afterAll(() => model.stop(true));

const upstream: Upstream = {
	origin: `http://127.0.0.1:${model.port}`, path: "/v1/messages", localTools: /^custom$/,
	signIn: async () => ({ authorization: "Bearer real" }),
	limits: (headers) => (headers.has("used") ? [{ window: "week", used: Number(headers.get("used")), resetsAt: "2026-12-28T16:00:00.000Z" }] : []),
};
const post = (path: string, body: unknown) =>
	new Request(`http://api${path}`, { method: "POST", headers: { authorization: "Bearer fake", "x-api-key": "fake" }, body: JSON.stringify(body) });

test("a request goes on with the real sign-in, and the answer comes back without it", async () => {
	const relay = new Relay(upstream);
	const answer = await relay.fetch(post("/v1/messages?beta=true", { model: "m", tools: [{ name: "Bash" }, { type: "custom" }] }));
	expect(await answer.text()).toBe("answer");
	expect(JSON.stringify([...answer.headers])).not.toContain("real");
	expect(received.pop()).toMatchObject({ path: "/v1/messages", authorization: "Bearer real", key: null });
	expect({ answered: relay.answered, models: [...relay.models], used: relay.limits[0]?.used, failure: relay.failure }).toEqual({ answered: 1, models: ["m"], used: 0.5, failure: undefined });
});

test("other paths, and tools that the provider would run, are turned down", async () => {
	const relay = new Relay(upstream);
	const before = received.length;
	const refused = [
		post("/api/oauth/profile", {}),
		post("/v1/messages/../../api/oauth/profile", {}),
		new Request("http://api/v1/messages"),
		post("/v1/messages", { tools: [{ type: "web_search_20250305", name: "web_search" }] }),
		post("/v1/messages", { tools: [{ type: "custom", tools: [{ type: "mcp" }] }] }),
		post("/v1/messages", { mcp_servers: [{ url: "https://example.com" }] }),
	];
	for (const request of refused) expect((await relay.fetch(request)).status).toBe(403);
	expect(received.length).toBe(before);
	expect(relay.answered).toBe(0);
});

test("only the API's own failures count as failures", async () => {
	const relay = new Relay(upstream);
	for (const [code, failed] of [[429, true], [400, false], [529, true], [200, false]] as const) {
		status = code;
		await relay.fetch(post("/v1/messages", {}));
		expect(relay.failure !== undefined).toBe(failed);
	}
	const unreachable = new Relay({ ...upstream, origin: "http://127.0.0.1:1" });
	expect((await unreachable.fetch(post("/v1/messages", {}))).status).toBe(502);
	expect(unreachable.failure).toContain("can't be reached");
});
