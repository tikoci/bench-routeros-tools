import { expect, test } from "bun:test";
import { join } from "node:path";
import { layoutProblems, loadScenario, type Scenario, SCENARIOS_DIR, scenarioNames } from "../../bench/scenario.ts";
import ospf from "../../suites/scenarios/ospf-failover/scenario.ts";

const dir = join(SCENARIOS_DIR, "ospf-failover");
const variant = (change: Partial<Scenario>): Scenario => ({ ...ospf, ...change });

test.each(scenarioNames())("%s is laid out correctly", async (name) => {
	expect((await loadScenario(name)).scenario.untouched.length).toBeGreaterThan(0);
});

test("an unknown scenario names the ones that exist", () => {
	expect(loadScenario("nope")).rejects.toThrow("ospf-failover");
});

test("layoutProblems finds what would make a check meaningless", () => {
	expect(layoutProblems(dir, variant({ broken: {} }))).toContain("broken/no-backup-path/ isn't listed in scenario.ts");
	expect(layoutProblems(dir, variant({ broken: { ...ospf.broken, ghost: ["failover"] } }))).toContain("broken/ghost/ has no config");
	expect(layoutProblems(dir, variant({ untouched: [] }))).toContain("an untouched lab must fail at least one check");
	expect(layoutProblems(dir, variant({ routers: { r1: ["a"], r2: [], r3: [] } }))).toContain('cable "a" has 1 end(s), not 2');
	expect(layoutProblems(dir, variant({ checks: ["failover"] }))).toContain("there is no check named management-port");
	expect(layoutProblems(dir, variant({ checks: [...ospf.checks, "failover"] }))).toContain("a check is listed twice");
	expect(layoutProblems(join(dir, "broken"), ospf)).toContain("task.md is missing");
});
