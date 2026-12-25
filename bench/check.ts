/**
 * Prove a scenario's grader before any model is graded by it: the untouched lab and
 * every broken variant must fail exactly the checks they should, and the solution none.
 */
import { join } from "node:path";
import { Lab } from "./lab.ts";
import type { CheckResult, Scenario } from "./scenario.ts";

export interface Case {
	name: string;
	/** Config directories to apply, in order. */
	apply: string[];
	mustFail: readonly string[];
}

export interface CaseReport {
	case: string;
	/** `error`: the lab or the grader broke, so the case says nothing about the scenario. */
	verdict: "as expected" | "wrong" | "error";
	problems: string[];
	checks: CheckResult[];
	seconds: number;
}

export interface ScenarioReport {
	scenario: string;
	routeros: string;
	cases: CaseReport[];
}

export function cases(scenario: Scenario): Case[] {
	return [
		{ name: "solution", apply: ["solution"], mustFail: [] },
		{ name: "untouched", apply: [], mustFail: scenario.untouched },
		...Object.entries(scenario.broken).map(([name, mustFail]) => ({
			name: `broken/${name}`,
			apply: ["solution", join("broken", name)],
			mustFail,
		})),
	];
}

/** How the checks' results differ from what the case must fail. */
export function mismatches(results: readonly CheckResult[], mustFail: readonly string[]): string[] {
	const names = new Set(results.map((r) => r.check));
	return [
		...mustFail.filter((c) => !names.has(c)).map((c) => `there is no check named ${c}`),
		...results.filter((r) => r.pass && mustFail.includes(r.check)).map((r) => `${r.check} passed but must fail (${r.detail})`),
		...results.filter((r) => !r.pass && !mustFail.includes(r.check)).map((r) => `${r.check} failed but must pass (${r.detail})`),
	];
}

async function runCase(lab: Lab, scenario: Scenario, c: Case): Promise<CaseReport> {
	const start = performance.now();
	const report = (verdict: CaseReport["verdict"], problems: string[], checks: CheckResult[]): CaseReport =>
		({ case: c.name, verdict, problems, checks, seconds: Math.round((performance.now() - start) / 1000) });
	try {
		await lab.reset();
		for (const dir of c.apply) await lab.apply(dir);
		const checks = await scenario.grade(lab);
		const problems = mismatches(checks, c.mustFail);
		return report(problems.length === 0 ? "as expected" : "wrong", problems, checks);
	} catch (error) {
		return report("error", [error instanceof Error ? error.message : String(error)], []);
	}
}

export async function checkScenario(options: {
	name: string;
	dir: string;
	scenario: Scenario;
	version: string;
	/** Copies of the lab to spread the cases over. */
	labs: number;
	signal: AbortSignal;
	onCase: (report: CaseReport) => void;
	onProgress: (message: string) => void;
}): Promise<ScenarioReport> {
	const { name, dir, scenario, version, signal, onCase, onProgress } = options;
	const queue = cases(scenario);
	const order = queue.map((c) => c.name);
	const reports: CaseReport[] = [];
	let routeros = version;

	const labs = Array.from({ length: Math.min(options.labs, queue.length) }, (_, i) =>
		new Lab({ prefix: `bench-${process.pid}-${i}`, dir, scenario, version }));
	try {
		// Each step waits for every lab: saving a snapshot stalls disk writes in all running
		// VMs, and a RouterOS command that waits on one can time out. Restoring doesn't.
		const step = async (what: string, act: (lab: Lab) => Promise<void>) => {
			const start = performance.now();
			await Promise.all(labs.map(act));
			onProgress(`${what} (${Math.round((performance.now() - start) / 1000)}s)`);
		};
		const work = (async () => {
			await step(`booted ${labs.length} lab(s)`, (lab) => lab.boot());
			await step("configured", (lab) => lab.configure());
			await step("saved snapshots", (lab) => lab.snapshot());
			routeros = labs[0]?.reportedVersion ?? version;
			await Promise.all(labs.map(async (lab) => {
				for (let c = queue.shift(); c && !signal.aborted; c = queue.shift()) {
					const report = await runCase(lab, scenario, c);
					if (signal.aborted) return;
					reports.push(report);
					onCase(report);
				}
			}));
		})();
		const stopped = new Promise<never>((_, reject) => {
			signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
		});
		await Promise.race([work, stopped]);
	} finally {
		await Promise.all(labs.map((lab) => lab.remove()));
	}
	reports.sort((a, b) => order.indexOf(a.case) - order.indexOf(b.case));
	return { scenario: name, routeros, cases: reports };
}
