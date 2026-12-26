/**
 * Prove a scenario's grader before any model is graded by it: the untouched lab and
 * every broken variant must fail exactly the checks they should, and the solution and
 * every alternative answer none.
 */
import { join } from "node:path";
import { allEnded, Lab } from "./lab.ts";
import { alternatives, type CheckResult, type Scenario } from "./scenario.ts";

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

export function cases(dir: string, scenario: Scenario): Case[] {
	return [
		{ name: "solution", apply: ["solution"], mustFail: [] },
		...alternatives(dir).map((name) => join("alternatives", name)).map((path) => ({ name: path, apply: [path], mustFail: [] })),
		{ name: "untouched", apply: [], mustFail: scenario.untouched },
		...Object.entries(scenario.broken).map(([name, mustFail]) => ({
			name: `broken/${name}`,
			apply: ["solution", join("broken", name)],
			mustFail,
		})),
	];
}

/** Throw unless the grader reported each of the scenario's checks exactly once. */
export function requireChecks(results: readonly CheckResult[], checks: readonly string[]): void {
	const reported = results.map((r) => r.check).sort();
	const declared = [...checks].sort();
	if (!Bun.deepEquals(reported, declared)) {
		throw new Error(`the grader reported these checks: ${reported.join(", ") || "none"}; it must report: ${declared.join(", ")}`);
	}
}

/** How the checks' results differ from what the case must fail. */
export function mismatches(results: readonly CheckResult[], mustFail: readonly string[]): string[] {
	return [
		...results.filter((r) => r.pass && mustFail.includes(r.check)).map((r) => `${r.check} passed but must fail (${r.detail})`),
		...results.filter((r) => !r.pass && !mustFail.includes(r.check)).map((r) => `${r.check} failed but must pass (${r.detail})`),
	];
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function runCase(lab: Lab, scenario: Scenario, c: Case): Promise<CaseReport> {
	const start = performance.now();
	const report = (verdict: CaseReport["verdict"], problems: string[], checks: CheckResult[]): CaseReport =>
		({ case: c.name, verdict, problems, checks, seconds: Math.round((performance.now() - start) / 1000) });
	try {
		await lab.reset();
		for (const dir of c.apply) await lab.apply(dir);
		const checks = await scenario.grade(lab);
		requireChecks(checks, scenario.checks);
		const problems = mismatches(checks, c.mustFail);
		return report(problems.length === 0 ? "as expected" : "wrong", problems, checks);
	} catch (error) {
		return report("error", [message(error)], []);
	}
}

export async function checkScenario(options: {
	name: string;
	dir: string;
	scenario: Scenario;
	version: string;
	/** Starts every machine's name. Unique to the run, so that it can't match a machine left by another. */
	prefix: string;
	/** Copies of the lab to spread the cases over. */
	labs: number;
	/** Ends the run at the next lab operation, removes the machines and throws the signal's reason. */
	signal: AbortSignal;
	onCase: (report: CaseReport) => void;
	onProgress: (message: string) => void;
}): Promise<ScenarioReport> {
	const { name, dir, scenario, version, prefix, signal, onCase, onProgress } = options;
	const queue = cases(dir, scenario);
	const order = queue.map((c) => c.name);
	const reports: CaseReport[] = [];
	let routeros = version;

	const labs = Array.from({ length: Math.min(options.labs, queue.length) }, (_, i) =>
		new Lab({ prefix: `${prefix}-${i}`, dir, scenario, version, signal }));
	const errors: unknown[] = [];
	try {
		// Each step waits for every lab: saving a snapshot stalls disk writes in all running
		// VMs, and a RouterOS command that waits on one can time out. Restoring doesn't.
		// It also means that nothing uses a machine any more when it is removed below.
		const step = async (what: string, act: (lab: Lab) => Promise<void>) => {
			const start = performance.now();
			await allEnded(labs.map(act));
			signal.throwIfAborted();
			onProgress(`${what} (${Math.round((performance.now() - start) / 1000)}s)`);
		};
		await step(`booted ${labs.length} lab(s)`, (lab) => lab.boot());
		await step("configured", (lab) => lab.configure());
		await step("saved snapshots", (lab) => lab.snapshot());
		routeros = labs[0]?.reportedVersion ?? version;
		await allEnded(labs.map(async (lab) => {
			for (let c = queue.shift(); c && !signal.aborted; c = queue.shift()) {
				const report = await runCase(lab, scenario, c);
				if (signal.aborted) return;
				reports.push(report);
				onCase(report);
			}
		}));
	} catch (error) {
		errors.push(error);
	}
	for (const removed of await Promise.allSettled(labs.map((lab) => lab.remove()))) {
		if (removed.status === "rejected") errors.push(removed.reason);
	}
	if (signal.aborted && !errors.includes(signal.reason)) errors.unshift(signal.reason);
	if (errors.length > 0) throw new Error(errors.map(message).join("; "));
	reports.sort((a, b) => order.indexOf(a.case) - order.indexOf(b.case));
	return { scenario: name, routeros, cases: reports };
}
