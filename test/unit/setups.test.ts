import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { installed, loadSetup, prompt, setupNames } from "../../bench/setups.ts";

test("every setup loads, and is told apart only by its own line", async () => {
	expect(setupNames()).toEqual(["bare", "centrs", "networka"]);
	const bare = prompt("Task.", ["r1", "r2"], await loadSetup("bare"), 30);
	for (const name of setupNames()) {
		const setup = await loadSetup(name);
		expect(prompt("Task.", ["r1", "r2"], setup, 30).split("\n").filter((l) => l === "" || l !== setup.prompt)).toEqual(bare.split("\n"));
	}
	expect(loadSetup("no-such-setup")).rejects.toThrow("there is: bare");
});

test("two runs that install the same tool at once both get it", async () => {
	const name = `test-${crypto.randomUUID()}`;
	const build = async (dir: string) => {
		await Bun.sleep(20);
		await Bun.write(join(dir, "file"), "x");
	};
	const [a, b] = await Promise.all([installed(name, build), installed(name, build)]);
	try {
		expect(a).toBe(b);
		expect(readdirSync(join(a, "..")).filter((n) => n.startsWith("tmp-"))).toEqual([]);
	} finally {
		await rm(a, { recursive: true });
	}
});
