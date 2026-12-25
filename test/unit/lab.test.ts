import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { join } from "node:path";
import { type ChrInstance, type MachineState, QuickCHR } from "@tikoci/quickchr";
import { checkScenario } from "../../bench/check.ts";
import { Lab, settle } from "../../bench/lab.ts";
import { SCENARIOS_DIR } from "../../bench/scenario.ts";
import scenario from "../../suites/scenarios/ospf-failover/scenario.ts";

const dir = join(SCENARIOS_DIR, "ospf-failover");

/** Stand in for quickchr: `machines` holds what exists on the host. */
function fakeQuickchr(options: { existing?: string[]; start?: (name: string) => Promise<void> } = {}) {
	const machines = new Set(options.existing);
	spyOn(QuickCHR, "add").mockImplementation(async ({ name = "" } = {}) => {
		await Bun.sleep(5);
		if (machines.has(name)) throw new Error(`Machine "${name}" already exists`);
		machines.add(name);
		return { name } as MachineState;
	});
	spyOn(QuickCHR, "start").mockImplementation(async ({ name = "" } = {}) => {
		await options.start?.(name);
		return {} as ChrInstance;
	});
	spyOn(QuickCHR, "get").mockImplementation((name) =>
		machines.has(name) ? ({ remove: async () => { machines.delete(name); } } as unknown as ChrInstance) : null);
	return machines;
}

afterEach(() => mock.restore());

describe("a lab removes", () => {
	test("only the machines it created", async () => {
		const machines = fakeQuickchr({ existing: ["bench-x-r1"] });
		const lab = new Lab({ prefix: "bench-x", dir, scenario, version: "7.25.3" });
		await expect(lab.boot()).rejects.toThrow("already exists");
		await lab.remove();
		expect([...machines]).toEqual(["bench-x-r1"]);
	});

	const check = (signal: AbortSignal) =>
		checkScenario({ name: "ospf-failover", dir, scenario, version: "7.25.3", labs: 2, signal, onCase: () => {}, onProgress: () => {} });

	test("machines that were still starting when the run was stopped", async () => {
		const stop = new AbortController();
		const machines = fakeQuickchr({ start: () => Bun.sleep(40) });
		setTimeout(() => stop.abort(), 1);
		await expect(check(stop.signal)).rejects.toThrow("stopped");
		expect(machines.size).toBe(0);
		await Bun.sleep(100); // nothing may turn up later either
		expect(machines.size).toBe(0);
	});

	test("machines that were still starting when another lab failed", async () => {
		const machines = fakeQuickchr({
			start: async (name) => {
				if (/-0-r\d$/.test(name)) throw new Error("no boot");
				await Bun.sleep(40);
			},
		});
		await expect(check(new AbortController().signal)).rejects.toThrow("no boot");
		expect(machines.size).toBe(0);
		await Bun.sleep(100); // nothing may turn up later either
		expect(machines.size).toBe(0);
	});

	test("nothing when the run was stopped before it began", async () => {
		fakeQuickchr();
		await expect(check(AbortSignal.abort())).rejects.toThrow();
		expect(QuickCHR.add).not.toHaveBeenCalled();
	});
});

describe("settle", () => {
	const good = (value: string) => value === "good";

	test("a good reading that ends after the limit isn't in time", async () => {
		const late = await settle(10, async () => { await Bun.sleep(30); return "good"; }, good);
		expect(late).toMatchObject({ value: "good", inTime: false });
		expect(await settle(1000, async () => "good", good)).toMatchObject({ inTime: true });
	});

	test("counts from when the clock started", async () => {
		expect(await settle(1000, async () => "good", good, performance.now() - 2000)).toMatchObject({ seconds: 2, inTime: false });
	});
});
