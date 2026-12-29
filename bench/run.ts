/** Give a scenario to an agent, once per planned session, and save what comes of it. */
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Agent, AGENTS, reference, type Transcript } from "./agents.ts";
import { requireChecks } from "./check.ts";
import { Lab } from "./lab.ts";
import { Relay } from "./relay.ts";
import { exhausted, isRejection, lock, newAttempt, type Outcome, type Plan, readLimits, readSessions, redact, type Session, save, unfinished, updateLimits, withoutUsage } from "./results.ts";
import { HOME, type Mount, runInSandbox } from "./sandbox.ts";
import { loadScenario, type Scenario, SCENARIOS_DIR } from "./scenario.ts";
import { countBase, isStrict, loadSetup, must, prepareBase, prompt, readUses, secrets, type Setup, SETUPS_DIR, USES } from "./setups.ts";

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Changes whenever the task, the lab, the grader, a setup or a package does. */
export async function inputsHash(scenario: string): Promise<string> {
	const hash = new Bun.CryptoHasher("sha256");
	for (const root of [join(SCENARIOS_DIR, scenario), SETUPS_DIR, import.meta.dir]) {
		for (const file of (await readdir(root, { recursive: true })).sort()) {
			const content = Bun.file(join(root, file));
			// A directory has no text of its own.
			if (await content.exists()) hash.update(`${file}\0`).update(await content.text());
		}
	}
	hash.update(await Bun.file(join(import.meta.dir, "..", "bun.lock")).text());
	return hash.digest("hex").slice(0, 16);
}

/** The agent's version, as it says itself inside the sandbox: a program that can't start there fails here. */
export async function agentVersion(agent: Agent, name: string): Promise<string> {
	const { mounts, env, versionCommand } = await agent.launch({ model: agent.defaultModel, effort: "low" });
	const home = await mkdtemp(join(tmpdir(), "bench-home-"));
	try {
		const output: string[] = [];
		const run = await runInSandbox({
			routers: {}, home, mounts, env, command: versionCommand, stdin: "", timeoutMs: 30_000,
			signal: new AbortController().signal, onLine: (line) => output.push(line),
		});
		const version = /\d+\.\d+\.\d+\S*/.exec(output.join("\n"))?.[0];
		if (run.exitCode !== 0 || !version) throw new Error(`${name} doesn't start in the sandbox (exit ${run.exitCode}): ${run.stderr.trim().slice(-500)}`);
		return version;
	} finally {
		await rm(home, { recursive: true, force: true });
	}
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
	/** How often each command was used so far, if that can be read. */
	uses(): Promise<Record<string, number> | undefined>;
	remove(): Promise<void>;
}

/** The routers as ssh will know them: the sandbox's names with the host keys of this lab. */
async function hostKeys(lab: Lab): Promise<string> {
	const lines = await Promise.all(lab.routers.map(async (router) => {
		const scan = await must(["ssh-keyscan", "-t", "ed25519", "-p", String(lab.services(router)[22]), "127.0.0.1"]);
		return scan.split("\n").filter((l) => l !== "" && !l.startsWith("#")).map((l) => l.replace(/^\S+/, router));
	}));
	const keys = lines.flat();
	if (keys.length === 0) throw new Error("the routers gave no ssh host keys");
	return `${keys.join("\n")}\n`;
}

/** A fresh home directory with ssh, REST and the setup's tool ready to use. */
async function workplace(lab: Lab, setupName: string, setup: Setup, skillsDir: string, keys: string): Promise<Workplace> {
	const dir = await mkdtemp(join(tmpdir(), "bench-home-"));
	const remove = () => rm(dir, { recursive: true, force: true });
	try {
		const home = join(dir, "home");
		const bin = join(dir, "bin");
		const system = join(dir, "system");
		const uses = join(dir, "uses");
		await Promise.all([mkdir(home), mkdir(bin), mkdir(system), writeFile(uses, "")]);
		const logins = await allLogins(lab);
		await prepareBase(home, logins, keys);
		const own = await setup.prepare({ home, bin, skillsDir: join(HOME, skillsDir), logins });
		return {
			home, env: own.env, versions: own.versions, remove,
			mounts: [{ from: bin, to: "/opt/tools/bin" }, { from: uses, to: USES, writable: true }, ...(await countBase(system, isStrict(setupName))), ...own.mounts],
			uses: () => readUses(uses, setup.tool),
		};
	} catch (error) {
		await remove();
		throw error;
	}
}

const allLogins = async (lab: Lab) => Object.fromEntries(await Promise.all(lab.routers.map(async (router) => [router, await lab.login(router)] as const)));
const services = (lab: Lab) => Object.fromEntries(lab.routers.map((router) => [router, lab.services(router)]));

/** Read every router with the setup's tool, from inside the sandbox. A setup that can't would be blamed on its tool. */
async function smokeTest(lab: Lab, name: string, setup: Setup, agent: Agent, keys: string, signal: AbortSignal): Promise<void> {
	const place = await workplace(lab, name, setup, agent.skillsDir, keys);
	try {
		const output: string[] = [];
		const run = await runInSandbox({
			routers: services(lab), home: place.home, mounts: place.mounts, env: { ...place.env, ROUTERS: lab.routers.join(" ") },
			command: ["bash", "-ec", setup.smoke], stdin: "", timeoutMs: 120_000, signal, onLine: (line) => output.push(line),
		});
		signal.throwIfAborted();
		const all = output.join("\n");
		const silent = lab.routers.filter((router) => !all.includes(router));
		if (run.exitCode !== 0 || silent.length > 0) {
			throw new Error(`the ${name} setup can't read ${silent.join(", ") || "the routers"} (exit ${run.exitCode}): ${`${all}\n${run.stderr}`.trim().slice(-800)}`);
		}
		// Once per router with its tool, and nothing that the tool itself started.
		const uses = await place.uses();
		const expected = setup.tool ? { [setup.tool]: lab.routers.length } : { ssh: lab.routers.length, curl: lab.routers.length };
		if (!Bun.deepEquals(uses, expected)) throw new Error(`the ${name} setup's commands aren't counted right: ${JSON.stringify(uses)}, not ${JSON.stringify(expected)}`);
	} finally {
		await place.remove();
	}
}

/**
 * What a session is worth. Only what can't be the agent's doing is an error, because an
 * error runs again and leaves no trace in the scores.
 */
export function judge(ended: { transcript: Pick<Transcript, "finished" | "error">; timedOut: boolean; relay?: Pick<Relay, "answered" | "failure"> | undefined }): { outcome: Outcome; error?: string } {
	const { transcript, timedOut, relay } = ended;
	if (transcript.finished) return { outcome: "graded" };
	if (relay?.failure) return { outcome: "error", error: relay.failure };
	// The model never got to act, so whatever went wrong isn't its doing.
	if (relay?.answered === 0) return { outcome: "error", error: "the agent never got an answer from its model" };
	if (timedOut) return { outcome: "graded" };
	return { outcome: "unclear", error: `the agent ended early: ${transcript.error ?? "it didn't say why"}` };
}

/** Run one session in a lab that was just reset, and save it. */
async function runSession(options: {
	plan: Plan; agent: Agent; lab: Lab; scenario: Scenario; task: string;
	setupName: string; setup: Setup; keys: string;
	/** The run's directory, and this attempt's inside it. */
	runDir: string; dir: string;
	signal: AbortSignal;
}): Promise<Session> {
	const { plan, agent, lab, scenario, task, setupName, setup, keys, runDir, dir, signal } = options;
	// The only secrets in the sandbox. They die with the lab, but don't belong in a public file.
	const hidden = Object.values(await allLogins(lab)).flatMap(secrets);
	const publish = (file: string, content: unknown) =>
		save(join(dir, file), redact(typeof content === "string" ? content : `${JSON.stringify(content, null, "\t")}\n`, hidden));

	const place = await workplace(lab, setupName, setup, agent.skillsDir, keys);
	try {
		const told = prompt(task, lab.routers, setup, { minutes: plan.minutes, strict: isStrict(setupName) });
		await publish("prompt.md", told);
		const { mounts, env, command } = await agent.launch({ model: plan.model, effort: plan.effort });
		const relay = agent.upstream && new Relay(agent.upstream);
		const output: string[] = [];
		const started = new Date().toISOString();
		const start = performance.now();
		const ran = await runInSandbox({
			routers: services(lab), api: relay?.fetch, home: place.home, mounts: [...place.mounts, ...mounts], env: { ...place.env, ...env },
			command, stdin: told, timeoutMs: plan.minutes * 60_000, signal, onLine: (line) => output.push(line),
		});
		const seconds = Math.round((performance.now() - start) / 1000);
		signal.throwIfAborted();
		await publish("transcript.jsonl", `${withoutUsage(output).join("\n")}\n`);
		if (ran.stderr.trim() !== "") await publish("stderr.txt", ran.stderr);

		const transcript = agent.read(output);
		const session: Session = {
			setup: setupName, ...judge({ transcript, timedOut: ran.timedOut, relay }), pass: false, checks: [], started, seconds,
			timedOut: ran.timedOut, models: [...(relay?.models ?? [])].sort(), tokens: transcript.tokens, requests: relay?.answered ?? 0,
			calls: transcript.calls.length,
			uses: await place.uses(),
			rejected: transcript.calls.filter(isRejection).length,
			versions: place.versions, finalMessage: transcript.finalMessage,
		};
		if (session.outcome !== "error") {
			let configs: string[][] = [];
			try {
				configs = await Promise.all(lab.routers.map((router) => lab.export(router)));
				session.checks = await scenario.grade(lab);
			} catch (error) {
				signal.throwIfAborted();
				session.outcome = "unclear";
				session.error = `the network can't be read: ${message(error)}`;
			}
			// Outside: a fault of the grader or of this machine's disk isn't the agent's, and ends the run.
			for (const [i, config] of configs.entries()) await publish(`${lab.routers[i]}.rsc`, `${config.join("\n")}\n`);
			if (session.outcome === "graded") requireChecks(session.checks, scenario.checks);
			session.pass = session.outcome === "graded" && session.checks.every((c) => c.pass);
		}
		// Before the session counts as done: resuming relies on it.
		await updateLimits(runDir, relay?.limits ?? []);
		// Last: an attempt without this file was cut off.
		await publish("session.json", session);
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
	const unlock = lock(options.dir);
	try {
		return await runLocked(options);
	} finally {
		unlock();
	}
}

async function runLocked(options: Parameters<typeof runPlan>[0]): Promise<Stopped | undefined> {
	const { plan, dir, prefix, maxUsed, signal, onProgress } = options;
	const earlier = await readSessions(dir);
	const left = unfinished(plan, earlier);
	if (left.length === 0) return undefined;

	let limits = await readLimits(dir);
	const limitReached = (): Stopped | undefined => {
		const reached = exhausted(limits, maxUsed, Date.now()).sort((a, b) => b.resetsAt.localeCompare(a.resetsAt));
		const [last] = reached;
		if (!last) return undefined;
		return { reason: "limit", until: last.resetsAt, detail: reached.map((l) => `${Math.round(l.used * 100)}% of the ${l.window === "week" ? "weekly" : "5-hour"} limit is used`).join(", ") };
	};
	const before = limitReached();
	if (before) return before;

	const agent = agentFor(plan);
	const version = await agentVersion(agent, plan.agent);
	if (version !== plan.agentVersion) throw new Error(`this run began with ${plan.agent} ${plan.agentVersion}, and this is ${version}: go back to that version, or start a new run`);
	await agent.upstream?.signIn(); // throws if it has run out, before anything boots
	const { dir: scenarioDir, scenario } = await loadScenario(plan.scenario);
	const task = await Bun.file(join(scenarioDir, "task.md")).text();
	const setups = new Map(await Promise.all([...new Set(left.map((s) => s.setup))].map(async (name) => [name, await loadSetup(name)] as const)));

	const lab = new Lab({ prefix, dir: scenarioDir, scenario, version: plan.routeros, signal });
	try {
		await lab.boot();
		// Before the scenario's firewall, which may block the test itself.
		await lab.requireIsolated();
		await lab.configure();
		await lab.snapshot();
		onProgress(`the lab is up on RouterOS ${lab.reportedVersion}`);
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
			const session = await runSession({ plan, agent, lab, scenario, task, setupName, setup, keys, runDir: dir, dir: attempt, signal });
			const failed = session.checks.filter((c) => !c.pass).map((c) => c.check);
			onProgress(`  ${session.outcome === "graded" ? (session.pass ? "pass" : `fail: ${failed.join(", ")}`) : `${session.outcome}: ${session.error}`} (${session.seconds}s, ${session.calls} commands)`);
			limits = await readLimits(dir);
			// Stop at the first one: whatever caused it, such as a spent limit, would hit the next too.
			if (session.outcome === "error") return limitReached() ?? { reason: "error", detail: session.error ?? "unknown" };
		}
		return undefined;
	} finally {
		await lab.remove();
	}
}
