/** The agents that can take a scenario: how to start each, and how to read what it did. */
import { chmod, mkdir, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Mount } from "./sandbox.ts";

export interface ToolCall {
	/** The shell command, or the tool's name for any other tool. */
	command: string;
	output: string;
}

/** A share of the subscription's allowance. */
export interface Limit {
	window: "5 hours" | "week";
	/** 0 to 1. */
	used: number;
	/** ISO 8601. */
	resetsAt: string;
}

export interface Tokens {
	/** Sent at full price: neither read from the cache nor written to it. */
	input: number;
	cacheRead: number;
	cacheWrite: number;
	output: number;
}

/** What an agent's output says about its session. */
export interface Transcript {
	/** The agent ended by itself, without an error. */
	finished: boolean;
	/** Why not, when the agent said so. */
	error?: string | undefined;
	/** The models that answered: a fallback shows here. */
	models: string[];
	calls: ToolCall[];
	/** Absent when the agent was stopped before it reported them. */
	tokens?: Tokens | undefined;
	limits: Limit[];
	finalMessage: string;
}

export interface Launch {
	mounts: Mount[];
	env: Record<string, string>;
	command: string[];
	/** Text that must not be saved. */
	secrets: string[];
}

export interface Agent {
	defaultModel: string;
	/** Hosts its model's API is on. */
	hosts: string[];
	/** Where it looks for skills, from its home directory. */
	skillsDir: string;
	version(): Promise<string>;
	/** Sign in and write its settings in `home`. Throws if the sign-in would run out within `minutes`. */
	prepare(options: { home: string; model: string; effort: string; minutes: number }): Promise<Launch>;
	/** `sessionLog`: what the agent itself saved in its home directory, if anything. */
	read(output: readonly string[], sessionLog: readonly string[]): Transcript;
	/** Where in the home directory that log is. */
	sessionLogs?: string;
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const number = (value: unknown): number => (typeof value === "number" ? value : 0);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The JSON objects among the lines. An agent stopped mid-line leaves half of one. */
function events(lines: readonly string[]): Json[] {
	return lines.flatMap((line) => {
		try {
			return [object(JSON.parse(line))];
		} catch {
			return [];
		}
	});
}

async function versionOf(command: string): Promise<string> {
	const run = Bun.spawnSync([command, "--version"]);
	if (!run.success) throw new Error(`${command} --version failed`);
	return /\d+\.\d+\.\d+\S*/.exec(run.stdout.toString())?.[0] ?? "unknown";
}

/** The program itself: `which` may find the shim of a version manager, which doesn't work in the sandbox. */
async function program(name: string): Promise<string> {
	const found = Bun.which(name);
	if (!found) throw new Error(`${name} isn't installed`);
	const path = await realpath(found);
	if (!path.endsWith("/mise")) return path;
	const real = Bun.spawnSync(["mise", "which", name]);
	if (!real.success) throw new Error(`mise can't find ${name}`);
	return realpath(real.stdout.toString().trim());
}

function requireTime(agent: string, expires: number, minutes: number): void {
	const left = Math.floor((expires - Date.now()) / 60_000);
	if (left < minutes) throw new Error(`the ${agent} sign-in runs out in ${left} minutes and the sandbox can't renew it: use ${agent} once, then resume`);
}

/** The time a JSON web token expires, in milliseconds. */
export function tokenExpiry(token: string): number {
	const claims = object(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()));
	return number(claims.exp) * 1000;
}

const CLAUDE_TOOLS = "Bash,Read,Edit,Write,Glob,Grep,Skill";

const claude: Agent = {
	defaultModel: "claude-sonnet-5-6",
	hosts: ["api.anthropic.com"],
	skillsDir: ".claude/skills",
	version: async () => versionOf(await program("claude")),

	async prepare({ home, model, effort, minutes }) {
		const saved = object(await Bun.file(join(homedir(), ".claude", ".credentials.json")).json());
		const login = object(saved.claudeAiOauth);
		requireTime("claude", number(login.expiresAt), minutes);
		await mkdir(join(home, ".claude"), { recursive: true });
		// Without the refresh token: using it in here would sign the maintainer out.
		const { refreshToken: _, refreshTokenExpiresAt: __, ...session } = login;
		await writeFile(join(home, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: session }), { mode: 0o600 });
		return {
			mounts: [{ from: await program("claude"), to: "/opt/agent/claude" }],
			env: { DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
			command: [
				"/opt/agent/claude", "-p", "--model", model, "--effort", effort,
				"--output-format", "stream-json", "--verbose",
				// No web tools, no subagents, and no connectors from the maintainer's account.
				"--tools", CLAUDE_TOOLS, "--strict-mcp-config", "--permission-mode", "bypassPermissions",
			],
			secrets: [text(login.accessToken)],
		};
	},

	read(output) {
		const calls = new Map<string, ToolCall>();
		const limits = new Map<Limit["window"], Limit>();
		const result: Transcript = { finished: false, models: [], calls: [], limits: [], finalMessage: "" };
		for (const event of events(output)) {
			for (const block of list(object(event.message).content).map(object)) {
				if (block.type === "tool_use") {
					const command = block.name === "Bash" ? text(object(block.input).command) : `${text(block.name)} ${JSON.stringify(block.input)}`;
					calls.set(text(block.id), { command, output: "" });
				}
				const call = block.type === "tool_result" ? calls.get(text(block.tool_use_id)) : undefined;
				if (call) call.output = text(block.content) || list(block.content).map((part) => text(object(part).text)).join("\n");
			}
			if (event.type === "rate_limit_event") {
				const info = object(event.rate_limit_info);
				const windows = object(info.unifiedWindows);
				for (const [key, window] of [["five_hour", "5 hours"], ["seven_day", "week"]] as const) {
					if (!(key in windows)) continue;
					const { utilization, resetsAt } = object(windows[key]);
					limits.set(window, { window, used: number(utilization), resetsAt: new Date(number(resetsAt) * 1000).toISOString() });
				}
			}
			if (event.type === "result") {
				result.finished = event.is_error === false;
				result.finalMessage = text(event.result);
				if (!result.finished) result.error = text(event.result) || text(event.subtype) || "unknown";
				const usage = Object.entries(object(event.modelUsage)).map(([model, u]) => ({ model, u: object(u) }));
				const sum = (field: string) => usage.reduce((total, { u }) => total + number(u[field]), 0);
				result.models = usage.map(({ model }) => model).sort();
				result.tokens = { input: sum("inputTokens"), cacheRead: sum("cacheReadInputTokens"), cacheWrite: sum("cacheCreationInputTokens"), output: sum("outputTokens") };
			}
		}
		return { ...result, calls: [...calls.values()], limits: [...limits.values()] };
	},
};

const codex: Agent = {
	defaultModel: "gpt-6.2-sol",
	hosts: ["chatgpt.com"],
	skillsDir: ".agents/skills",
	sessionLogs: ".codex/sessions",
	version: async () => versionOf(await program("codex")),

	async prepare({ home, model, effort, minutes }) {
		const saved = object(await Bun.file(join(homedir(), ".codex", "auth.json")).json());
		const tokens = object(saved.tokens);
		requireTime("codex", tokenExpiry(text(tokens.access_token)), minutes);
		await mkdir(join(home, ".codex"), { recursive: true });
		// Without the refresh token, for the same reason as above.
		await writeFile(join(home, ".codex", "auth.json"), JSON.stringify({ ...saved, tokens: { ...tokens, refresh_token: "" } }), { mode: 0o600 });
		return {
			mounts: [{ from: dirname(dirname(await program("codex"))), to: "/opt/agent" }],
			env: {},
			command: [
				"/opt/agent/bin/codex", "exec", "--json", "--skip-git-repo-check", "--model", model, "--effort", effort,
				"--dangerously-bypass-approvals-and-sandbox", // bubblewrap is the sandbox
				// `apps` are the connectors on the maintainer's ChatGPT account.
				"--web-search", "disabled", "--disable", "apps", "--disable", "plugins", "--no-subagents", "--no-read-memories", "-",
			],
			secrets: [text(tokens.access_token), text(tokens.id_token), text(tokens.account_id)].filter((s) => s !== ""),
		};
	},

	read(output, sessionLog) {
		const result: Transcript = { finished: false, models: [], calls: [], limits: [], finalMessage: "" };
		for (const event of events(output)) {
			const item = object(event.item);
			if (event.type === "item.completed" && item.type === "command_execution") {
				result.calls.push({ command: text(item.command), output: text(item.aggregated_output) });
			}
			if (event.type === "item.completed" && item.type === "agent_message") result.finalMessage = text(item.text);
			if (event.type === "turn.completed") {
				const usage = object(event.usage);
				result.finished = true;
				result.tokens = {
					input: number(usage.input_tokens) - number(usage.cached_input_tokens) - number(usage.cache_write_input_tokens),
					cacheRead: number(usage.cached_input_tokens),
					cacheWrite: number(usage.cache_write_input_tokens),
					output: number(usage.output_tokens),
				};
			}
			if (event.type === "turn.failed" || event.type === "error") result.error = text(object(event.error).message) || text(event.message) || "unknown";
		}
		const models = new Set<string>();
		for (const { type, payload } of events(sessionLog)) {
			if (type === "turn_context") models.add(text(object(payload).model));
			const limits = object(object(payload).rate_limits);
			const read = (["primary", "secondary"] as const).map((key) => object(limits[key])).filter((l) => "used_percent" in l);
			if (read.length === 0) continue;
			result.limits = read.map((l) => ({
				window: number(l.window_minutes) > 300 ? "week" : "5 hours",
				used: number(l.used_percent) / 100,
				resetsAt: new Date(number(l.resets_at) * 1000).toISOString(),
			}));
		}
		return { ...result, models: [...models].sort() };
	},
};

/** Applies the reference solution over ssh. It costs nothing and tries out everything but the model. */
export function reference(solution: string): Agent {
	return {
		defaultModel: "none",
		hosts: [],
		skillsDir: ".claude/skills",
		version: async () => "0",
		async prepare({ home }) {
			const script = join(home, "solve");
			await writeFile(script, [
				"#!/bin/bash",
				"for file in /opt/solution/*.rsc; do",
				'  while read -r line; do',
				'    if [[ $line == /* ]]; then ssh -n "$(basename "$file" .rsc)" "$line"; fi',
				'  done < "$file"',
				"done",
				"echo finished",
			].join("\n"));
			await chmod(script, 0o755);
			return { mounts: [{ from: solution, to: "/opt/solution" }], env: {}, command: ["/home/user/solve"], secrets: [] };
		},
		read: (output) => ({ finished: output.at(-1) === "finished", models: [], calls: [], limits: [], finalMessage: output.join("\n") }),
	};
}

export const AGENTS: Readonly<Record<string, Agent>> = { claude, codex };
