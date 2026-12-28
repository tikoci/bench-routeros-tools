#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CHANNELS, type Channel, QuickCHR, resolveVersion } from "@tikoci/quickchr";
import { AGENTS } from "./agents.ts";
import { type CaseReport, checkScenario } from "./check.ts";
import { report } from "./report.ts";
import { type Plan, readPlan, readSessions, RESULTS_DIR, save, sessionOrder } from "./results.ts";
import { agentFor, agentVersion, inputsHash, runPlan } from "./run.ts";
import { loadScenario, scenarioNames } from "./scenario.ts";
import { loadSetup, must, setupNames } from "./setups.ts";

/** More sessions than this need the maintainer's word: they spend a subscription (AGENTS.md). */
const MAX_SESSIONS = 12;

const USAGE = `Usage: bun run bench <command>

  check [scenario…]   prove that each scenario's grader works. Boots CHRs; calls no model.
      --labs <n>        copies of the lab to run at once (default 2; more is limited by disk speed)
      --json <file>     also write the full result to a new file
  run <scenario>      give it to an agent, once per setup and round, and grade the network
      --agent <name>    ${Object.keys(AGENTS).join(", ")}, or reference: the solution, which costs nothing (default claude)
      --model <name>    default: ${Object.entries(AGENTS).map(([name, a]) => `${a.defaultModel} for ${name}`).join(", ")}
      --effort <level>  default: high
      --setups <a,b>    default: ${setupNames().join(",")}. Add -only for a tool without ssh and curl
                        next to it, such as centrs-only
      --rounds <n>      sessions per setup (default 1)
      --minutes <n>     time limit of a session (default 30)
      --sessions <n>    the most sessions to allow (default ${MAX_SESSIONS})
      --max-used <n>    stop at this percentage of a usage limit (default 80)
  resume <directory>  go on with a run that stopped (also takes --max-used)
  report <directory>  print a run's results as Markdown

  --routeros <v>      check, run: channel or version (default: $BENCH_ROUTEROS, else stable)

Exit code: 0 done or as expected, 1 a grader is wrong, 2 something broke or the command is
invalid, 3 a run stopped at a usage limit and can be resumed.`;

function printCase(report: CaseReport): void {
	const mark = { "as expected": "ok   ", wrong: "WRONG", error: "ERROR" }[report.verdict];
	const failed = report.checks.filter((c) => !c.pass).map((c) => c.check);
	console.log(`${mark} ${report.case} (${report.seconds}s) fails: ${failed.join(", ") || "none"}`);
	for (const problem of report.problems) console.log(`      ${problem}`);
}

/** The first signal stops the run and removes its machines; the second quits at once. */
function stopOnSignal(prefix: string): AbortSignal {
	const stop = new AbortController();
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.on(signal, () => {
			if (stop.signal.aborted) {
				let left = "";
				try {
					left = QuickCHR.list().map((m) => m.name).filter((n) => n.startsWith(prefix)).join(", ");
				} catch {
					// Quit all the same: the name pattern below covers them.
				}
				console.error(`bench: quit without cleaning up. Left: every machine named ${prefix}-…${left && ` (now ${left})`}. Remove each with "quickchr remove <name>".`);
				process.exit(130);
			}
			console.error("bench: stopping; the machines are removed once a boot or snapshot under way has ended (again to quit at once)");
			stop.abort(new Error("stopped"));
		});
	}
	return stop.signal;
}

const isChannel = (v: string): v is Channel => (CHANNELS as readonly string[]).includes(v);
const exactVersion = async (v: string) => (isChannel(v) ? await resolveVersion(v) : v);
const newPrefix = () => `bench-${crypto.randomUUID().slice(0, 8)}`;

async function check(names: readonly string[], options: { routeros: string; labs: number; json: string | undefined }): Promise<number> {
	if (options.json && existsSync(options.json)) throw new Error(`${options.json} exists; results are never overwritten`);
	const prefix = newPrefix();
	const signal = stopOnSignal(prefix);
	const version = await exactVersion(options.routeros);
	const reports = [];
	for (const name of names.length > 0 ? names : scenarioNames()) {
		const { dir, scenario } = await loadScenario(name);
		console.log(`${name} on RouterOS ${version}`);
		reports.push(await checkScenario({ name, dir, scenario, version, prefix, labs: options.labs, signal, onCase: printCase, onProgress: (m) => console.log(m) }));
	}
	if (options.json) await save(options.json, reports);

	const verdicts = reports.flatMap((r) => r.cases.map((c) => c.verdict));
	if (verdicts.includes("error")) return 2;
	return verdicts.includes("wrong") ? 1 : 0;
}

async function goOn(plan: Plan, dir: string, maxUsed: number): Promise<number> {
	const prefix = newPrefix();
	const stopped = await runPlan({ plan, dir, prefix, maxUsed, signal: stopOnSignal(prefix), onProgress: (m) => console.log(m) });
	console.log(`\n${report(plan, await readSessions(dir))}\n`);
	if (!stopped) return 0;
	console.error(stopped.reason === "limit"
		? `bench: stopped: ${stopped.detail}. After ${stopped.until}: bun run bench resume ${dir}`
		: `bench: stopped: ${stopped.detail}. To go on: bun run bench resume ${dir}`);
	return stopped.reason === "limit" ? 3 : 2;
}

async function run(scenario: string, options: Omit<Plan, "scenario" | "sessions" | "inputs" | "commit" | "created" | "model" | "agentVersion"> & { model: string | undefined; setups: string[]; rounds: number; most: number; maxUsed: number }): Promise<number> {
	const { agent, effort, minutes, setups, rounds, most, maxUsed } = options;
	const sessions = sessionOrder(setups, rounds);
	if (agent !== "reference" && sessions.length > most) throw new Error(`that is ${sessions.length} sessions; allow them with --sessions ${sessions.length}`);
	await loadScenario(scenario);
	await Promise.all(setups.map(loadSetup));
	const takesIt = agentFor({ agent, scenario });
	const model = options.model ?? takesIt.defaultModel;
	const created = new Date().toISOString();
	const plan: Plan = {
		scenario, routeros: await exactVersion(options.routeros), agent, agentVersion: await agentVersion(takesIt, agent), model, effort, minutes, sessions, inputs: await inputsHash(scenario),
		commit: (await must(["git", "describe", "--always", "--dirty", "--abbrev=12"], { cwd: import.meta.dir })).trim(), created,
	};
	const name = `${created.slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-${scenario}-${model === "none" ? agent : model}`;
	// The reference solution's runs are trials, not results.
	const dir = agent === "reference" ? join(import.meta.dir, "..", ".scratch", "results", name) : join(RESULTS_DIR, name);
	await mkdir(dirname(dir), { recursive: true });
	await mkdir(dir);
	await save(join(dir, "plan.json"), plan);
	console.log(`${sessions.length} session(s): ${sessions.join(", ")}\n${dir}`);
	return goOn(plan, dir, maxUsed);
}

async function resume(dir: string, maxUsed: number): Promise<number> {
	const plan = await readPlan(dir);
	if ((await inputsHash(plan.scenario)) !== plan.inputs) {
		throw new Error(`the scenario, the setups, bench itself or a package changed since this run began (commit ${plan.commit}), so its sessions wouldn't be comparable; start a new run`);
	}
	return goOn(plan, dir, maxUsed);
}

async function main(): Promise<number> {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		options: {
			routeros: { type: "string", default: Bun.env.BENCH_ROUTEROS ?? "stable" },
			labs: { type: "string", default: "2" },
			json: { type: "string" },
			agent: { type: "string", default: "claude" },
			model: { type: "string" },
			effort: { type: "string", default: "high" },
			setups: { type: "string", default: setupNames().join(",") },
			rounds: { type: "string", default: "1" },
			minutes: { type: "string", default: "30" },
			sessions: { type: "string", default: String(MAX_SESSIONS) },
			"max-used": { type: "string", default: "80" },
			help: { type: "boolean", short: "h", default: false },
		},
	});
	const [command, ...rest] = positionals;
	if (values.help) {
		console.log(USAGE);
		return 0;
	}
	const count = (name: "labs" | "rounds" | "minutes" | "sessions" | "max-used"): number => {
		const n = Number(values[name]);
		if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} takes a whole number from 1`);
		return n;
	};
	const [target] = rest;
	const maxUsed = count("max-used") / 100;
	if (maxUsed > 1) throw new Error("--max-used takes a percentage up to 100");
	if (command === "check") return check(rest, { routeros: values.routeros, labs: count("labs"), json: values.json });
	if (command === "run" && target !== undefined && rest.length === 1) {
		return run(target, {
			routeros: values.routeros, agent: values.agent, model: values.model, effort: values.effort, minutes: count("minutes"),
			setups: values.setups.split(","), rounds: count("rounds"), most: count("sessions"), maxUsed,
		});
	}
	if (command === "resume" && target !== undefined && rest.length === 1) return resume(resolve(target), maxUsed);
	if (command === "report" && target !== undefined && rest.length === 1) {
		console.log(report(await readPlan(target), await readSessions(target)));
		return 0;
	}
	console.error(USAGE);
	return 2;
}

try {
	process.exitCode = await main();
} catch (error) {
	console.error(`bench: ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 2;
}
