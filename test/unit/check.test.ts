import { describe, expect, test } from "bun:test";
import { cases, mismatches } from "../../bench/check.ts";
import type { CheckResult } from "../../bench/scenario.ts";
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

	test("reports an expected check the grader never ran", () => {
		expect(mismatches([result("b", true)], ["a"])).toEqual(["there is no check named a"]);
	});
});

test("a broken variant is the solution plus one mistake", () => {
	expect(cases(ospf).map((c) => c.name).slice(0, 2)).toEqual(["solution", "untouched"]);
	expect(cases(ospf).find((c) => c.name === "broken/no-backup-path")).toEqual({
		name: "broken/no-backup-path",
		apply: ["solution", "broken/no-backup-path"],
		mustFail: ["failover"],
	});
});
