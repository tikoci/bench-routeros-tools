import { expect, test } from "bun:test";
import { AGENTS, tokenExpiry } from "../../bench/agents.ts";

const lines = (...events: unknown[]) => events.map((e) => JSON.stringify(e));
const { claude, codex } = AGENTS;

test("Claude's stream gives its calls, tokens and limits", () => {
	const read = claude!.read([
		...lines(
			{ type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "Bash", input: { command: "ssh r1 /export" } }] } },
			{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "1", content: "text" }] } },
			{ type: "assistant", message: { content: [{ type: "tool_use", id: "2", name: "Read", input: { file_path: "/x" } }] } },
			{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "2", content: [{ type: "text", text: "parts" }] }] } },
			{ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.4, resetsAt: 1798405200 }, seven_day: { utilization: 0.46, resetsAt: 1798473600 } } } },
			{ type: "result", is_error: false, result: "done", modelUsage: { m: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } } },
		),
		'{"cut off',
	], []);
	expect(read).toEqual({
		finished: true, models: ["m"], finalMessage: "done",
		calls: [{ command: "ssh r1 /export", output: "text" }, { command: 'Read {"file_path":"/x"}', output: "parts" }],
		tokens: { input: 1, cacheRead: 3, cacheWrite: 4, output: 2 },
		limits: [{ window: "5 hours", used: 0.4, resetsAt: "2026-12-27T21:00:00.000Z" }, { window: "week", used: 0.46, resetsAt: "2026-12-28T16:00:00.000Z" }],
	});
});

test("a Claude session that ends in an error, or doesn't end, isn't finished", () => {
	expect(claude!.read(lines({ type: "result", is_error: true, result: "limit reached" }), [])).toMatchObject({ finished: false, error: "limit reached" });
	const cutOff = claude!.read(lines({ type: "system" }), []);
	expect(cutOff.finished).toBe(false);
	expect(cutOff.tokens).toBeUndefined();
});

test("Codex's events and its session log give the same", () => {
	const read = codex!.read(lines(
		{ type: "item.started", item: { type: "command_execution", command: "x", aggregated_output: "" } },
		{ type: "item.completed", item: { type: "command_execution", command: "ssh r1 /export", aggregated_output: "text" } },
		{ type: "item.completed", item: { type: "agent_message", text: "done" } },
		{ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 6, cache_write_input_tokens: 1, output_tokens: 5 } },
	), lines(
		{ type: "turn_context", payload: { model: "m" } },
		{ type: "event_msg", payload: { rate_limits: { primary: { used_percent: 54, window_minutes: 300, resets_at: 1798405200 }, secondary: { used_percent: 8, window_minutes: 10080, resets_at: 1798473600 } } } },
	));
	expect(read).toEqual({
		finished: true, models: ["m"], finalMessage: "done", calls: [{ command: "ssh r1 /export", output: "text" }],
		tokens: { input: 3, cacheRead: 6, cacheWrite: 1, output: 5 },
		limits: [{ window: "5 hours", used: 0.54, resetsAt: "2026-12-27T21:00:00.000Z" }, { window: "week", used: 0.08, resetsAt: "2026-12-28T16:00:00.000Z" }],
	});
	expect(codex!.read(lines({ type: "turn.failed", error: { message: "limit" } }), [])).toMatchObject({ finished: false, error: "limit" });
});

test("a token's expiry is read from its claims", () => {
	expect(tokenExpiry(`x.${Buffer.from('{"exp":12}').toString("base64url")}.y`)).toBe(12_000);
});
