import { afterAll, expect, test } from "bun:test";
import { Relay, remoteContent, type Upstream } from "../../bench/relay.ts";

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

test("the provider isn't sent to the web for an image or a document", async () => {
	const url = "https://example.com/solution.png";
	const inMessage = (block: unknown) => ({ messages: [{ role: "user", content: [block] }] });
	const remote = [
		inMessage({ type: "image", source: { type: "url", url } }),
		inMessage({ type: "document", source: { type: "url", url } }),
		inMessage({ type: "tool_result", content: [{ type: "image", source: { type: "url", url } }] }),
		inMessage({ type: "document", source: { type: "content", content: [{ type: "image", source: { type: "url", url } }] } }),
		{ input: [{ type: "message", content: [{ type: "input_image", image_url: url }] }] },
		{ input: [{ type: "function_call_output", output: [{ type: "input_file", file_url: url }] }] },
	];
	const relay = new Relay(upstream);
	const before = received.length;
	for (const body of remote) expect((await relay.fetch(post("/v1/messages", body))).status).toBe(403);
	expect(received.length).toBe(before);

	expect(remoteContent(inMessage({ type: "image", source: { type: "base64", data: "" } }))).toBe(false);
	expect(remoteContent({ input: [{ content: [{ type: "input_image", image_url: "data:image/png;base64," }] }] })).toBe(false);
	expect(remoteContent(inMessage({ type: "tool_use", input: { type: "image", source: { type: "url" } } }))).toBe(false);
	expect(remoteContent({ tools: [{ input_schema: { properties: { image_url: { type: "string" }, source: { type: "url" } } } }] })).toBe(false);
});

test("an answer that breaks off is a failure of the API; an agent that hangs up isn't", async () => {
	let more: () => void = () => {};
	const breaks = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data(socket) {
		socket.write("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n");
		more = () => socket.terminate();
	} } });
	try {
		const at = { ...upstream, origin: `http://127.0.0.1:${breaks.port}` };
		const relay = new Relay(at);
		const reader = (await relay.fetch(post("/v1/messages", {}))).body?.getReader();
		expect(new TextDecoder().decode((await reader?.read())?.value)).toBe("hello");
		more();
		expect(reader?.read()).rejects.toThrow();
		await Bun.sleep(50);
		expect(relay.failure).toContain("broke off");

		const hangsUp = new Relay(at);
		const stop = new AbortController();
		const answer = await hangsUp.fetch(new Request(post("/v1/messages", {}), { signal: stop.signal }));
		stop.abort();
		await answer.text().catch(() => {});
		expect(hangsUp.failure).toBeUndefined();
	} finally {
		breaks.stop(true);
	}
});

test("a limit that a response leaves out keeps its last reading", async () => {
	const windows = [["week", "5 hours"], ["5 hours"]] as const;
	let n = 0;
	const relay = new Relay({ ...upstream, limits: () => (windows[n++] ?? []).map((window) => ({ window, used: n / 10, resetsAt: "" })) });
	for (const _ of windows) await relay.fetch(post("/v1/messages", {}));
	expect(relay.limits.map((l) => [l.window, l.used]).sort()).toEqual([["5 hours", 0.2], ["week", 0.1]]);
});
