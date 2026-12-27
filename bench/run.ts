/** Give a scenario to an agent, once per planned session, and save what comes of it. */
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Agent, AGENTS, type Launch, reference, type Transcript } from "./agents.ts";
import { requireChecks } from "./check.ts";
import { Lab } from "./lab.ts";
import { exhausted, isRejection, newAttempt, type Plan, readSessions, redact, type Session, save, unfinished } from "./results.ts";
import { HOME, type Mount, runInSandbox, type SandboxResult } from "./sandbox.ts";
import { loadScenario, type Scenario, SCENARIOS_DIR } from "./scenario.ts";
import { loadSetup, must, prepareBase, prompt, type Setup, SETUPS_DIR } from "./setups.ts";

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Changes whenever the task, the lab, the grader or a setup does. */
export async function inputsHash(scenario: string): Promise<string> {
	const hash = new Bun.CryptoHasher("sha256");
	for (const root of [join(SCENARIOS_DIR, scenario), SETUPS_DIR, import.meta.dir]) {
		for (const file of (await readdir(root, { recursive: true })).sort()) {
			const content = Bun.file(join(root, file));
			// A directory has no text of its own.
			if (await content.exists()) hash.update(`${file}\0`).update(await content.text());
		}
	}
	return hash.digest("hex").slice(0, 16);
}

export function agentFor(plan: Pick<Plan, "agent" | "scenario">): Agent {
	const agent = plan.agent === "reference" ? reference(join(SCENARIOS_DIR, plan.scenario, "solution")) : AGENTS[plan.agent];
	if (!agent) throw new Error(`no agent "${plan.agent}"; there is: ${[...Object.keys(AGENTS), "reference"].join(", ")}`);
	return agent;
}

interface Workplace {
	home: string;
	mounts: Mount[];
	env: Record<string, string>;
	versions: Record<string, string>;
	remove(): Promise<void>;
}

/** The routers as ssh will know them: the sandbox's names with the host keys of this lab. */
async function hostKeys(lab: Lab): Promise<string> {
	const lines = await Promise.all(lab.routers.map(async (router) => {
		const scan = await must(["ssh-keyscan", "-t", "ed25519", "-p", String(lab.access(router).services[22]), "127.0.0.1"]);
		return scan.split("\n").filter((l) => l !== "" && !l.startsWith("#")).map((l) => l.replace(/^\S+/, router));
	}));
	const keys = lines.flat();
	if (keys.length === 0) throw new Error("the routers gave no ssh host keys");
	return `${keys.join("\n")}\n`;
}

/** A fresh home directory with ssh, REST and the setup's tool ready to use. */
async function workplace(lab: Lab, setup: Setup, skillsDir: string, keys: string): Promise<Workplace> {
	const dir = await mkdtemp(join(tmpdir(), "bench-home-"));
	const remove = () => rm(dir, { recursive: true, force: true });
	try {
		const home = join(dir, "home");
		const bin = join(dir, "bin");
		await Promise.all([mkdir(home), mkdir(bin)]);
		const logins = Object.fromEntries(lab.routers.map((router) => [router, lab.access(router).login]));
		const base = await prepareBase(home, logins, keys);
		const own = await setup.prepare({ home, bin, skillsDir: join(HOME, skillsDir), logins });
		return { home, mounts: [{ from: bin, to: "/opt/tools/bin" }, ...own.mounts], env: { ...base, ...own.env }, versions: own.versions, remove };
	} catch (error) {
		await remove();
		throw error;
	}
}

const services = (lab: Lab) => Object.fromEntries(lab.routers.map((router) => [router, lab.access(router).services]));

/** Read every router with the setup's tool, from inside the sandbox. A setup that can't would be blamed on its tool. */
async function smokeTest(lab: Lab, name: string, setup: Setup, agent: Agent, keys: string, signal: AbortSignal): Promise<void> {
	const place = await workplace(lab, setup, agent.skillsDir, keys);
	try {
		const output: string[] = [];
		const run = await runInSandbox({
			routers: services(lab), allowedHosts: [], home: place.home, mounts: place.mounts, env: { ...place.env, ROUTERS: lab.routers.join(" ") },
			command: ["bash", "-ec", setup.smoke], stdin: "", timeoutMs: 120_000, signal, onLine: (line) => output.push(line),
		});
		signal.throwIfAborted();
		const all = output.join("\n");
		const silent = lab.routers.filter((router) => !all.includes(router));
		if (run.exitCode !== 0 || silent.length > 0) {
			throw new Error(`the ${name} setup can't read ${silent.join(", ") || "the routers"} (exit ${run.exitCode}): ${`${all}\n${run.stderr}`.trim().slice(-800)}`);
		}
	} finally {
		await place.remove();
	}
}

async function readLogs(home: string, agent: Agent): Promise<string[]> {
	if (!agent.sessionLogs) return [];
	const dir = join(home, agent.sessionLogs);
	const files = await readdir(dir, { recursive: true }).catch(() => []);
	const logs = await Promise.all(files.filter((f) => f.endsWith(".jsonl")).sort().map((f) => Bun.file(join(dir, f)).text()));
	return logs.flatMap((log) => log.split("\n"));
}

/** What the agent did, or why it couldn't. Doesn't throw for what goes wrong with the agent. */
interface Work {
	launch?: Launch;
	ran?: SandboxResult;
	transcript: Transcript;
	output: string[];
	seconds: number;
}

async function work(options: { plan: Plan; agent: Agent; lab: Lab; place: Workplace; told: string; signal: AbortSignal }): Promise<Work> {
	const { plan, agent, lab, place, told, signal } = options;
	const launch = await agent.prepare({ home: place.home, model: plan.model, effort: plan.effort, minutes: plan.minutes + 5 });
	const output: string[] = [];
	const start = performance.now();
	const ran = await runInSandbox({
		routers: services(lab), allowedHosts: agent.hosts, home: place.home,
		mounts: [...place.mounts, ...launch.mounts], env: { ...place.env, ...launch.env },
		command: launch.command, stdin: told, timeoutMs: plan.minutes * 60_000, signal, onLine: (line) => output.push(line),
	});
	const seconds = Math.round((performance.now() - start) / 1000);
	return { launch, ran, output, seconds, transcript: agent.read(output, await readLogs(place.home, agent)) };
}

/** Run one session in a lab that was just reset, and save it. */
async function runSession(options: {
	plan: Plan; agent: Agent; version: string; lab: Lab; scenario: Scenario; task: string;
	setupName: string; setup: Setup; keys: string; dir: string; signal: AbortSignal;
}): Promise<Session> {
	const { plan, agent, version, lab, scenario, task, setupName, setup, keys, dir, signal } = options;
	const place = await workplace(lab, setup, agent.skillsDir, keys);
	try {
		const started = new Date().toISOString();
		const told = prompt(task, lab.routers, setup, plan.minutes);
		await save(join(dir, "prompt.md"), told);
		const { launch, ran, transcript, output, seconds } = await work({ plan, agent, lab, place, told, signal });
		signal.throwIfAborted();

		const secrets = [...(launch?.secrets ?? []), ...lab.routers.map((router) => lab.access(router).login.password)];
		const clean = (text: string) => redact(text, secrets);
		await save(join(dir, "transcript.jsonl"), clean(`${output.join("\n")}\n`));

		const session: Session = {
			setup: setupName, outcome: "graded", pass: false, checks: [], started, seconds,
			timedOut: ran?.timedOut ?? false, models: transcript.models, tokens: transcript.tokens,
			calls: transcript.calls.length,
			toolCalls: transcript.calls.filter((c) => setup.uses.test(c.command)).length,
			rejected: transcript.calls.filter(isRejection).length,
			refusedHosts: ran?.refusedHosts ?? [], limits: transcript.limits,
			versions: { [plan.agent]: version, ...place.versions },
			finalMessage: clean(transcript.finalMessage),
		};
		if (!transcript.finished && !session.timedOut) {
			session.outcome = "error";
			session.error = clean(transcript.error ?? `the agent stopped with exit code ${ran?.exitCode}: ${ran?.stderr.trim().slice(-500)}`);
		} else {
			try {
				for (const router of lab.routers) await save(join(dir, `${router}.rsc`), clean(`${(await lab.export(router)).join("\n")}\n`));
				session.checks = await scenario.grade(lab);
				requireChecks(session.checks, scenario.checks);
				session.pass = session.checks.every((c) => c.pass);
			} catch (error) {
				signal.throwIfAborted();
				session.outcome = "ungradable";
				session.error = clean(message(error));
			}
		}
		// Last: an attempt without this file was cut off.
		await save(join(dir, "session.json"), session);
		return session;
	} finally {
		await place.remove();
	}
}

/** Why a run ended before its last session. */
export type Stopped = { reason: "limit"; until: string; detail: string } | { reason: "error"; detail: string };

/** Run what is left of a plan. Returns why it stopped, if it isn't done. */
export async function runPlan(options: {
	plan: Plan;
	/** The run's directory under results/. */
	dir: string;
	prefix: string;
	/** Stop before a session when this share of a usage limit is spent, 0 to 1. */
	maxUsed: number;
	signal: AbortSignal;
	onProgress: (message: string) => void;
}): Promise<Stopped | undefined> {
	const { plan, dir, prefix, maxUsed, signal, onProgress } = options;
	const earlier = await readSessions(dir);
	const left = unfinished(plan, earlier);
	if (left.length === 0) return undefined;

	let limits = earlier.at(-1)?.session.limits ?? [];
	const limitReached = (): Stopped | undefined => {
		const [first, ...others] = exhausted(limits, maxUsed, Date.now()).sort((a, b) => b.resetsAt.localeCompare(a.resetsAt));
		if (!first) return undefined;
		return { reason: "limit", until: first.resetsAt, detail: [first, ...others].map((l) => `${Math.round(l.used * 100)}% of the ${l.window === "week" ? "weekly" : "5-hour"} limit is used`).join(", ") };
	};
	const before = limitReached();
	if (before) return before;

	const agent = agentFor(plan);
	const version = await agent.version();
	const { dir: scenarioDir, scenario } = await loadScenario(plan.scenario);
	const task = await Bun.file(join(scenarioDir, "task.md")).text();
	const setups = new Map(await Promise.all([...new Set(left.map((s) => s.setup))].map(async (name) => [name, await loadSetup(name)] as const)));

	const lab = new Lab({ prefix, dir: scenarioDir, scenario, version: plan.routeros, signal });
	try {
		await lab.boot();
		await lab.configure();
		await lab.snapshot();
		onProgress(`the lab is up on RouterOS ${lab.reportedVersion}`);
		await lab.requireIsolated();
		const keys = await hostKeys(lab);
		for (const [name, setup] of setups) {
			await smokeTest(lab, name, setup, agent, keys, signal);
			onProgress(`the ${name} setup reaches every router`);
		}

		for (const { index, setup: setupName } of left) {
			const stopped = limitReached();
			if (stopped) return stopped;
			const setup = setups.get(setupName);
			if (!setup) throw new Error(`the ${setupName} setup wasn't loaded`);
			await lab.reset();
			const attempt = await newAttempt(dir, index, setupName);
			onProgress(`session ${index + 1} of ${plan.sessions.length}: ${setupName}`);
			const session = await runSession({ plan, agent, version, lab, scenario, task, setupName, setup, keys, dir: attempt, signal });
			const failed = session.checks.filter((c) => !c.pass).map((c) => c.check);
			onProgress(`  ${session.outcome === "graded" ? (session.pass ? "pass" : `fail: ${failed.join(", ")}`) : `${session.outcome}: ${session.error}`} (${session.seconds}s, ${session.calls} calls)`);
			if (session.limits.length > 0) limits = session.limits;
			// Stop at the first one: whatever caused it, such as a spent limit, would hit the next too.
			if (session.outcome === "error") return limitReached() ?? { reason: "error", detail: session.error ?? "unknown" };
		}
		return undefined;
	} finally {
		await lab.remove();
	}
}
