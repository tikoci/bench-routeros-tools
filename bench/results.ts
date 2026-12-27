/** What a run saves, and the choices that depend on it. Nothing here is ever overwritten. */
import { existsSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Limit, Tokens, ToolCall } from "./agents.ts";
import type { CheckResult } from "./scenario.ts";

export const RESULTS_DIR = join(import.meta.dir, "..", "results");

/** A run's plan, saved before its first session. */
export interface Plan {
	scenario: string;
	/** An exact version, so that a resumed run gets the same one. */
	routeros: string;
	agent: string;
	model: string;
	effort: string;
	minutes: number;
	/** Setups in the order they run, one per session. */
	sessions: string[];
	/** Of the task, the lab, the grader and the setups. A run can't be resumed once they change. */
	inputs: string;
	commit: string;
	created: string;
}

/**
 * graded: the agent finished or ran out of time, and the grader judged the network.
 * ungradable: the agent finished, but the grader couldn't read the network. The agent may
 * have cut it off, so a person has to look; running it again would hide that.
 * error: the agent didn't get to finish. The session says nothing and runs again.
 */
export type Outcome = "graded" | "ungradable" | "error";

export interface Session {
	setup: string;
	outcome: Outcome;
	/** Every check passed. */
	pass: boolean;
	error?: string | undefined;
	checks: CheckResult[];
	started: string;
	/** Of the agent's work, without the lab's preparation and the grading. */
	seconds: number;
	timedOut: boolean;
	models: string[];
	tokens?: Tokens | undefined;
	/** Commands and other tool calls. */
	calls: number;
	/** Calls that use the setup's tool. */
	toolCalls: number;
	/** Calls that hold a command which RouterOS turned down. */
	rejected: number;
	/** Hosts it tried to reach in vain. */
	refusedHosts: string[];
	limits: Limit[];
	versions: Record<string, string>;
	finalMessage: string;
}

/** Each setup once per round, in an order that starts one further each time: limits and time of day then hit all alike. */
export function sessionOrder(setups: readonly string[], rounds: number): string[] {
	return Array.from({ length: rounds }, (_, round) => setups.map((_, i) => setups[(i + round) % setups.length] ?? "")).flat();
}

/** Messages with which RouterOS, or centrs on its behalf, turns down a command. */
const REJECTED = /bad command name|no such command|syntax error|expected end of command|expected command name|input does not match any value|no such item|unknown parameter|ambiguous value|invalid value|value of [\w-]+ (expects|must|contains|out of)|\bfailure: |"error":\s?[45]\d\d|"code":\s?"(validation|routeros)\//;

/** Whether a router turned something down. Skills quote the same messages, so only calls that reach for a router count. */
export const isRejection = ({ command, output }: ToolCall): boolean =>
	/\b(ssh|curl|centrs|nw)\b/.test(command) && !/SKILL\.md|\/skills\//.test(command) && REJECTED.test(output);

/** The windows in which at least `share` of the allowance is used and that haven't been reset since. */
export function exhausted(limits: readonly Limit[], share: number, now: number): Limit[] {
	return limits.filter((l) => l.used >= share && Date.parse(l.resetsAt) > now);
}

export function redact(text: string, secrets: readonly string[]): string {
	return secrets.filter((s) => s !== "").reduce((result, secret) => result.replaceAll(secret, "<redacted>"), text);
}

const attempts = (dir: string, prefix: string) =>
	existsSync(join(dir, "sessions")) ? readdirSync(join(dir, "sessions")).filter((name) => name.startsWith(`${prefix}-`)).length : 0;
const prefixOf = (index: number) => String(index + 1).padStart(2, "0");

/** A new directory for the next attempt at a session. */
export async function newAttempt(dir: string, index: number, setup: string): Promise<string> {
	const path = join(dir, "sessions", `${prefixOf(index)}-${setup}-${attempts(dir, prefixOf(index)) + 1}`);
	await mkdir(join(dir, "sessions"), { recursive: true });
	await mkdir(path);
	return path;
}

export async function save(path: string, content: unknown): Promise<void> {
	await writeFile(path, typeof content === "string" ? content : `${JSON.stringify(content, null, "\t")}\n`, { flag: "wx" });
}

export async function readPlan(dir: string): Promise<Plan> {
	return (await Bun.file(join(dir, "plan.json")).json()) as Plan;
}

/** Every attempt that ended, in order. An attempt that was cut off has no session.json. */
export async function readSessions(dir: string): Promise<{ index: number; session: Session }[]> {
	if (!existsSync(join(dir, "sessions"))) return [];
	const found: { index: number; session: Session }[] = [];
	for (const name of readdirSync(join(dir, "sessions")).sort()) {
		const file = Bun.file(join(dir, "sessions", name, "session.json"));
		if (await file.exists()) found.push({ index: Number.parseInt(name, 10) - 1, session: (await file.json()) as Session });
	}
	return found;
}

/** The sessions that have no usable result yet. */
export function unfinished(plan: Plan, sessions: readonly { index: number; session: Session }[]): { index: number; setup: string }[] {
	const done = new Set(sessions.filter((s) => s.session.outcome !== "error").map((s) => s.index));
	return plan.sessions.map((setup, index) => ({ index, setup })).filter(({ index }) => !done.has(index));
}
