/** What a scenario folder under suites/scenarios/ has to provide. */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Lab } from "./lab.ts";

export interface CheckResult {
	check: string;
	pass: boolean;
	/** What was observed, for a person reading the report. */
	detail: string;
}

export interface Scenario {
	/** Router name → the cables on its ether2, ether3, … (ether1 is management). */
	routers: Readonly<Record<string, readonly string[]>>;
	/** Every check grade() reports, exactly once each time. */
	checks: readonly string[];
	/** The checks an untouched lab must fail. It must pass all the others. */
	untouched: readonly string[];
	/** Directory under broken/ → the checks that mistake must fail, and no others. */
	broken: Readonly<Record<string, readonly string[]>>;
	/** Judge the lab. Throw when it can't be read: that is an error, not a failed check. */
	grade(lab: Lab): Promise<CheckResult[]>;
}

export const SCENARIOS_DIR = join(import.meta.dir, "..", "suites", "scenarios");

export function scenarioNames(): string[] {
	return readdirSync(SCENARIOS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

export async function loadScenario(name: string): Promise<{ dir: string; scenario: Scenario }> {
	if (!scenarioNames().includes(name)) {
		throw new Error(`no scenario "${name}"; there is: ${scenarioNames().join(", ")}`);
	}
	const dir = join(SCENARIOS_DIR, name);
	const { default: scenario } = (await import(join(dir, "scenario.ts"))) as { default: Scenario };
	const problems = layoutProblems(dir, scenario);
	if (problems.length > 0) throw new Error(`scenario ${name}: ${problems.join("; ")}`);
	return { dir, scenario };
}

/** Other right answers, each a directory under alternatives/. They replace the solution. */
export function alternatives(dir: string): string[] {
	const path = join(dir, "alternatives");
	return existsSync(path) ? readdirSync(path).sort() : [];
}

/** Everything wrong with a scenario folder that can be seen without booting it. */
export function layoutProblems(dir: string, scenario: Scenario): string[] {
	const problems: string[] = [];
	if (!existsSync(join(dir, "task.md"))) problems.push("task.md is missing");

	const configDirs = ["lab", "solution", ...alternatives(dir).map((a) => join("alternatives", a)), ...Object.keys(scenario.broken).map((c) => join("broken", c))];
	for (const configDir of configDirs) {
		const files = existsSync(join(dir, configDir)) ? readdirSync(join(dir, configDir)) : [];
		if (files.length === 0) problems.push(`${configDir}/ has no config`);
		for (const file of files) {
			if (!file.endsWith(".rsc") || !(file.slice(0, -4) in scenario.routers)) {
				problems.push(`${configDir}/${file} doesn't belong to a router`);
			}
		}
	}
	const brokenDirs = existsSync(join(dir, "broken")) ? readdirSync(join(dir, "broken")) : [];
	for (const name of brokenDirs) {
		if (!(name in scenario.broken)) problems.push(`broken/${name}/ isn't listed in scenario.ts`);
	}
	if (brokenDirs.length === 0) problems.push("there are no broken variants");

	const ends = new Map<string, number>();
	for (const cable of Object.values(scenario.routers).flat()) ends.set(cable, (ends.get(cable) ?? 0) + 1);
	for (const [cable, count] of ends) {
		if (count !== 2) problems.push(`cable "${cable}" has ${count} end(s), not 2`);
	}
	if (new Set(scenario.checks).size !== scenario.checks.length) problems.push("a check is listed twice");
	if (scenario.untouched.length === 0) problems.push("an untouched lab must fail at least one check");
	for (const [name, checks] of Object.entries(scenario.broken)) {
		if (checks.length === 0) problems.push(`broken/${name} must fail at least one check`);
	}
	for (const check of new Set([...scenario.untouched, ...Object.values(scenario.broken).flat()])) {
		if (!scenario.checks.includes(check)) problems.push(`there is no check named ${check}`);
	}
	return problems;
}
