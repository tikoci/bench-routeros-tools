import { expect, test } from "bun:test";
import { AGENTS, tokenExpiry } from "../../bench/agents.ts";

const lines = (...events: unknown[]) => events.map((e) => JSON.stringify(e));
const { claude, codex } = AGENTS;

test("Claude's stream gives its shell commands and tokens", () => {
	expect(claude!.read([
		...lines(
			{ type: "assistant", message: { content: [{ type: "tool_use", id: "1", name: "Bash", input: { command: "ssh r1 /export" } }] } },
			{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "1", content: [{ type: "text", text: "text" }] }] } },
			{ type: "assistant", message: { content: [{ type: "tool_use", id: "2", name: "Read", input: { file_path: "/x" } }] } },
			{ type: "assistant", message: { content: [{ type: "tool_use", id: "3", name: "Bash", input: { command: "sleep 9" } }] } },
			{ type: "result", is_error: false, result: "done", modelUsage: { m: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } } },
		),
		'{"cut off',
	])).toEqual({
		finished: true, finalMessage: "done", calls: [{ command: "ssh r1 /export", output: "text" }, { command: "sleep 9", output: "" }],
		tokens: { input: 1, cacheRead: 3, cacheWrite: 4, output: 2 },
	});
});

test("Codex's events count the same commands, one that was cut off included", () => {
	expect(codex!.read(lines(
		{ type: "item.started", item: { id: "1", type: "command_execution", command: "ssh r1 /export", aggregated_output: "" } },
		{ type: "item.completed", item: { id: "1", type: "command_execution", command: "ssh r1 /export", aggregated_output: "text" } },
		{ type: "item.completed", item: { id: "2", type: "file_change" } },
		{ type: "item.started", item: { id: "3", type: "command_execution", command: "sleep 9", aggregated_output: "" } },
		{ type: "item.completed", item: { id: "4", type: "agent_message", text: "done" } },
		{ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 6, cache_write_input_tokens: 1, output_tokens: 5 } },
	))).toEqual({
		finished: true, finalMessage: "done", calls: [{ command: "ssh r1 /export", output: "text" }, { command: "sleep 9", output: "" }],
		tokens: { input: 3, cacheRead: 6, cacheWrite: 1, output: 5 },
	});
});

test("an agent that reports an error, or doesn't end, isn't finished", () => {
	expect(claude!.read(lines({ type: "result", is_error: true, result: "too long" }))).toMatchObject({ finished: false, error: "too long" });
	expect(claude!.read(lines({ type: "system" }))).toEqual({ finished: false, finalMessage: "", calls: [] });
	expect(codex!.read(lines({ type: "turn.failed", error: { message: "too long" } }))).toMatchObject({ finished: false, error: "too long" });
});

test("both APIs' headers give the same limits, and a rejection is a full one", () => {
	const claudeHeaders = (status: string) => new Headers({
		"anthropic-ratelimit-unified-5h-utilization": "0.54", "anthropic-ratelimit-unified-5h-reset": "1798405200", "anthropic-ratelimit-unified-5h-status": status,
		"anthropic-ratelimit-unified-7d-utilization": "0.08", "anthropic-ratelimit-unified-7d-reset": "1798473600", "anthropic-ratelimit-unified-7d-status": "allowed",
	});
	const expected = [{ window: "5 hours", used: 0.54, resetsAt: "2026-12-27T21:00:00.000Z" }, { window: "week", used: 0.08, resetsAt: "2026-12-28T16:00:00.000Z" }] as const;
	expect(claude!.upstream!.limits(claudeHeaders("allowed"))).toEqual([...expected]);
	expect(claude!.upstream!.limits(claudeHeaders("rejected"))[0]!.used).toBe(1);
	expect(codex!.upstream!.limits(new Headers({
		"x-codex-primary-used-percent": "54", "x-codex-primary-window-minutes": "300", "x-codex-primary-reset-at": "1798405200",
		"x-codex-secondary-used-percent": "8", "x-codex-secondary-window-minutes": "10080", "x-codex-secondary-reset-at": "1798473600",
	}))).toEqual([...expected]);
	expect(claude!.upstream!.limits(new Headers())).toEqual([]);
	expect(codex!.upstream!.limits(new Headers())).toEqual([]);
});

test("a token's expiry is read from its claims", () => {
	expect(tokenExpiry(`x.${Buffer.from('{"exp":12}').toString("base64url")}.y`)).toBe(12_000);
});
