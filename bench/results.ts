/** What a run saves, and the choices that depend on it. Nothing here is ever overwritten. */
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { link, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ShellCall, Tokens } from "./agents.ts";
import type { Limit } from "./relay.ts";
import type { CheckResult } from "./scenario.ts";

export const RESULTS_DIR = join(import.meta.dir, "..", "results");

/** A run's plan, saved before its first session. */
export interface Plan {
	scenario: string;
	/** An exact version, so that a resumed run gets the same one. */
	routeros: string;
	agent: string;
	/** A run can't be resumed with another one. */
	agentVersion: string;
	model: string;
	effort: string;
	minutes: number;
	/** Setups in the order they run, one per session. */
	sessions: string[];
	/** Of the task, the lab, the grader, the setups and the packages. A run can't be resumed once they change. */
	inputs: string;
	commit: string;
	created: string;
}

/**
 * graded: the agent finished or ran out of time, and the grader judged the network.
 * unclear: the network couldn't be read afterwards, or the agent ended early while its model
 * worked. It may have cut the routers off or stopped itself, so a person has to look;
 * running it again would hide that.
 * error: the model's API failed. The session says nothing and runs again.
 */
export type Outcome = "graded" | "unclear" | "error";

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
	/** Requests that the model answered. */
	requests: number;
	/** Shell commands the agent ran. */
	calls: number;
	/** Command → how often it ran, however many are in one shell command. Results from before 2026-12-28 lack it. */
	uses?: Record<string, number> | undefined;
	/** Those with a RouterOS command that was turned down. */
	rejected: number;
	versions: Record<string, string>;
	finalMessage: string;
}

/** Each setup once per round, in an order that starts one further each time: limits and time of day then hit all alike. */
export function sessionOrder(setups: readonly string[], rounds: number): string[] {
	return Array.from({ length: rounds }, (_, round) => setups.map((_, i) => setups[(i + round) % setups.length] ?? "")).flat();
}

/** Messages with which RouterOS, or centrs on its behalf, turns down a command. */
const REJECTED = /bad command name|no such command|syntax error|expected end of command|expected command name|input does not match any value|no such item|unknown parameter|ambiguous value|invalid value|value of [\w-]+ (expects|must|contains|out of)|\bfailure: |requested URL returned error: [45]\d\d|"error":\s?[45]\d\d|"code":\s?"(validation|routeros)\//;

/** Whether a router turned something down. Skills quote the same messages, so only calls that reach for a router count. */
export const isRejection = ({ command, output }: ShellCall): boolean =>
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

/** Write a new file. It exists complete or not at all, even if this process is killed. */
export async function save(path: string, content: unknown): Promise<void> {
	const part = `${path}.${crypto.randomUUID()}.part`;
	try {
		await writeFile(part, typeof content === "string" ? content : `${JSON.stringify(content, null, "\t")}\n`);
		await link(part, path); // unlike rename(), it refuses to replace a file
	} finally {
		await rm(part, { force: true });
	}
}

/**
 * Keep other processes from working on the same run. Returns what ends that. The lock is a
 * socket name that only one process can hold; Linux frees it when that process ends,
 * however it ends.
 */
export function lock(dir: string): () => void {
	const name = `\0bench-${Bun.hash(realpathSync(dir)).toString(16)}`;
	try {
		const held = Bun.listen({ unix: name, socket: { data() {} } });
		held.unref();
		return () => held.stop(true);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
		throw new Error(`another process is working on this run (${dir})`);
	}
}

export async function readPlan(dir: string): Promise<Plan> {
	return (await Bun.file(join(dir, "plan.json")).json()) as Plan;
}

/** Every attempt that ended, in the order they ran. An attempt that was cut off has no session.json. */
export async function readSessions(dir: string): Promise<{ index: number; session: Session }[]> {
	if (!existsSync(join(dir, "sessions"))) return [];
	const found: { index: number; session: Session }[] = [];
	for (const name of readdirSync(join(dir, "sessions")).sort()) {
		const file = Bun.file(join(dir, "sessions", name, "session.json"));
		if (await file.exists()) found.push({ index: Number.parseInt(name, 10) - 1, session: (await file.json()) as Session });
	}
	return found.sort((a, b) => a.session.started.localeCompare(b.session.started));
}

/**
 * How much of the subscription was used after the last session, for going on with the run
 * later. That's the maintainer's business, so Git ignores the file and no result repeats it.
 */
const limitsFile = (dir: string) => join(dir, "limits.json");

export async function readLimits(dir: string): Promise<Limit[]> {
	const file = Bun.file(limitsFile(dir));
	return (await file.exists()) ? ((await file.json()) as Limit[]) : [];
}

/** Keep the newer reading of each limit, and return them all. A session that never reached the model has none. */
export async function updateLimits(dir: string, read: readonly Limit[]): Promise<Limit[]> {
	const limits = [...new Map([...(await readLimits(dir)), ...read].map((l) => [l.window, l])).values()];
	const part = `${limitsFile(dir)}.part`;
	await writeFile(part, `${JSON.stringify(limits)}\n`);
	await rename(part, limitsFile(dir));
	return limits;
}

/** A transcript without the lines in which Claude Code reports how much of the subscription is used. */
export const withoutUsage = (lines: readonly string[]): string[] => lines.filter((line) => !line.startsWith('{"type":"rate_limit_event"'));

/** The planned sessions that still have to run. */
export function unfinished(plan: Plan, sessions: readonly { index: number; session: Session }[]): { index: number; setup: string }[] {
	const done = new Set(sessions.filter((s) => s.session.outcome !== "error").map((s) => s.index));
	return plan.sessions.map((setup, index) => ({ index, setup })).filter(({ index }) => !done.has(index));
}
