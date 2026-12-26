import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { cases, mismatches, requireChecks } from "../../bench/check.ts";
import { type CheckResult, SCENARIOS_DIR } from "../../bench/scenario.ts";
import ospf from "../../suites/scenarios/ospf-failover/scenario.ts";

const result = (check: string, pass: boolean): CheckResult => ({ check, pass, detail: "seen" });

describe("mismatches", () => {
	test("is empty when exactly the expected checks fail", () => {
		expect(mismatches([result("a", false), result("b", true)], ["a"])).toEqual([]);
		expect(mismatches([result("a", true)], [])).toEqual([]);
	});

	test("reports a check that passes on a lab that must fail it", () => {
		expect(mismatches([result("a", true)], ["a"])).toEqual(["a passed but must fail (seen)"]);
	});

	test("reports a check that fails for the wrong reason", () => {
		expect(mismatches([result("a", false), result("b", false)], ["a"])).toEqual(["b failed but must pass (seen)"]);
	});
});

test("requireChecks refuses a missing, repeated or unknown check", () => {
	expect(() => requireChecks([result("b", true), result("a", false)], ["a", "b"])).not.toThrow();
	expect(() => requireChecks([], ["a"])).toThrow("none");
	expect(() => requireChecks([result("a", true)], ["a", "b"])).toThrow("must report: a, b");
	expect(() => requireChecks([result("a", true), result("a", true)], ["a"])).toThrow("a, a");
	expect(() => requireChecks([result("a", true), result("x", true)], ["a"])).toThrow("a, x");
	expect(() => requireChecks([result("a, b", true)], ["a", "b"])).toThrow("must report");
});

test("a broken variant is the solution plus one mistake, and an alternative stands alone", () => {
	const all = cases(join(SCENARIOS_DIR, "ospf-failover"), ospf);
	expect(all[0]).toEqual({ name: "solution", apply: ["solution"], mustFail: [] });
	expect(all).toContainEqual({ name: "alternatives/filtered-redistribution", apply: ["alternatives/filtered-redistribution"], mustFail: [] });
	expect(all.find((c) => c.name === "broken/no-backup-path")).toEqual({
		name: "broken/no-backup-path",
		apply: ["solution", "broken/no-backup-path"],
		mustFail: ["failover"],
	});
});
