/** The agents that can take a scenario: how to start each, and how to read what it did. */
import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Limit, Upstream } from "./relay.ts";
import { API, type Mount } from "./sandbox.ts";

/** A shell command that the agent ran. Its other tools, which differ between agents, aren't counted. */
export interface ShellCall {
	command: string;
	/** Empty when the agent was stopped before the command ended. */
	output: string;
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
	calls: ShellCall[];
	/** Absent when the agent was stopped before it reported them. */
	tokens?: Tokens | undefined;
	finalMessage: string;
}

export interface Launch {
	mounts: Mount[];
	env: Record<string, string>;
	command: string[];
	/** Prints the agent's version. It also proves that the program starts in the sandbox. */
	versionCommand: string[];
}

export interface Agent {
	defaultModel: string;
	/** Its model. An agent without one is given no way out at all. */
	upstream?: Upstream;
	/** Where it looks for skills, from its home directory. */
	skillsDir: string;
	launch(options: { model: string; effort: string }): Promise<Launch>;
	read(output: readonly string[]): Transcript;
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

/** The time a JSON web token expires, in milliseconds. */
export function tokenExpiry(token: string): number {
	const claims = object(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()));
	return number(claims.exp) * 1000;
}

function requireValid(agent: string, expires: number): void {
	if (expires < Date.now() + 60_000) throw new Error(`the ${agent} sign-in has run out: use ${agent} once to renew it`);
}

/** A limit from two header values: the share used, and when it resets in seconds since 1970. */
function limit(window: Limit["window"], used: number, resetsAt: string | null): Limit[] {
	return resetsAt === null || Number.isNaN(used) ? [] : [{ window, used, resetsAt: new Date(Number(resetsAt) * 1000).toISOString() }];
}

const claude: Agent = {
	defaultModel: "claude-sonnet-5-6",
	skillsDir: ".claude/skills",

	upstream: {
		origin: "https://api.anthropic.com",
		path: "/v1/messages",
		localTools: /^custom$/,
		async signIn() {
			const login = object(object(await Bun.file(join(homedir(), ".claude", ".credentials.json")).json()).claudeAiOauth);
			requireValid("claude", number(login.expiresAt));
			return { authorization: `Bearer ${text(login.accessToken)}` };
		},
		limits: (headers) => ([["5h", "5 hours"], ["7d", "week"]] as const).flatMap(([key, window]) => {
			const field = (name: string) => headers.get(`anthropic-ratelimit-unified-${key}-${name}`);
			return limit(window, field("status") === "rejected" ? 1 : Number(field("utilization") ?? Number.NaN), field("reset"));
		}),
	},

	async launch({ model, effort }) {
		return {
			mounts: [{ from: await program("claude"), to: "/opt/agent/claude" }],
			env: {
				ANTHROPIC_BASE_URL: API,
				CLAUDE_CODE_OAUTH_TOKEN: "added-by-the-relay",
				DISABLE_AUTOUPDATER: "1",
				CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
				CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", // every session starts without one, so looking for it is wasted
			},
			command: [
				"/opt/agent/claude", "-p", "--model", model, "--effort", effort, "--output-format", "stream-json", "--verbose",
				// No web tools and no subagents.
				"--tools", "Bash,Read,Edit,Write,Glob,Grep,Skill", "--strict-mcp-config", "--permission-mode", "bypassPermissions",
			],
			versionCommand: ["/opt/agent/claude", "--version"],
		};
	},

	read(output) {
		const calls = new Map<string, ShellCall>();
		const result: Transcript = { finished: false, calls: [], finalMessage: "" };
		for (const event of events(output)) {
			for (const block of list(object(event.message).content).map(object)) {
				if (block.type === "tool_use" && block.name === "Bash") calls.set(text(block.id), { command: text(object(block.input).command), output: "" });
				const call = block.type === "tool_result" ? calls.get(text(block.tool_use_id)) : undefined;
				if (call) call.output = text(block.content) || list(block.content).map((part) => text(object(part).text)).join("\n");
			}
			if (event.type === "result") {
				result.finished = event.is_error === false;
				result.finalMessage = text(event.result);
				if (!result.finished) result.error = text(event.result) || text(event.subtype) || "unknown";
				const usage = Object.values(object(event.modelUsage)).map(object);
				const sum = (field: string) => usage.reduce((total, u) => total + number(u[field]), 0);
				result.tokens = { input: sum("inputTokens"), cacheRead: sum("cacheReadInputTokens"), cacheWrite: sum("cacheCreationInputTokens"), output: sum("outputTokens") };
			}
		}
		return { ...result, calls: [...calls.values()] };
	},
};

const codex: Agent = {
	defaultModel: "gpt-6.2-sol",
	skillsDir: ".agents/skills",

	upstream: {
		origin: "https://chatgpt.com",
		path: "/backend-api/codex/responses",
		localTools: /^(function|custom|namespace)$/,
		async signIn() {
			const tokens = object(object(await Bun.file(join(homedir(), ".codex", "auth.json")).json()).tokens);
			const token = text(tokens.access_token);
			if (token === "") throw new Error("codex isn't signed in with a ChatGPT subscription");
			requireValid("codex", tokenExpiry(token));
			return { authorization: `Bearer ${token}`, "chatgpt-account-id": text(tokens.account_id) };
		},
		limits: (headers) => ["primary", "secondary"].flatMap((key) => {
			const field = (name: string) => headers.get(`x-codex-${key}-${name}`);
			return limit(Number(field("window-minutes")) > 300 ? "week" : "5 hours", Number(field("used-percent") ?? Number.NaN) / 100, field("reset-at"));
		}),
	},

	async launch({ model, effort }) {
		const provider = `{ name = "relay", base_url = "${API}/backend-api/codex", wire_api = "responses", requires_openai_auth = false }`;
		return {
			mounts: [{ from: dirname(dirname(await program("codex"))), to: "/opt/agent" }],
			env: {},
			command: [
				"/opt/agent/bin/codex", "exec", "--json", "--skip-git-repo-check", "--model", model, "--effort", effort,
				"--dangerously-bypass-approvals-and-sandbox", // bubblewrap is the sandbox
				"-c", 'model_provider="relay"', "-c", `model_providers.relay=${provider}`,
				// `apps` are the connectors on the maintainer's ChatGPT account.
				"--web-search", "disabled", "--disable", "apps", "--disable", "plugins", "--disable", "image_generation", "--no-subagents", "--no-read-memories", "-",
			],
			versionCommand: ["/opt/agent/bin/codex", "--version"],
		};
	},

	read(output) {
		const calls = new Map<string, ShellCall>();
		const result: Transcript = { finished: false, calls: [], finalMessage: "" };
		for (const event of events(output)) {
			const item = object(event.item);
			if (item.type === "command_execution") calls.set(text(item.id), { command: text(item.command), output: text(item.aggregated_output) });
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
			if (event.type === "turn.failed") result.error = text(object(event.error).message) || "unknown";
		}
		return { ...result, calls: [...calls.values()] };
	},
};

/** Applies the reference solution over ssh. It costs nothing and tries out everything but the model. */
export function reference(solution: string): Agent {
	return {
		defaultModel: "none",
		skillsDir: ".claude/skills",
		launch: async () => ({
			mounts: [{ from: solution, to: "/opt/solution" }],
			env: {},
			command: ["bash", "-c", [
				"for file in /opt/solution/*.rsc; do",
				"  while read -r line; do",
				'    if [[ $line == /* ]]; then INSIDE_A_TOOL=1 ssh -n "$(basename "$file" .rsc)" "$line"; fi',
				'  done < "$file"',
				"done",
				"echo finished",
			].join("\n")],
			versionCommand: ["echo", "1.0.0"],
		}),
		read: (output) => ({ finished: output.at(-1) === "finished", calls: [], finalMessage: output.join("\n") }),
	};
}

export const AGENTS: Readonly<Record<string, Agent>> = { claude, codex };
