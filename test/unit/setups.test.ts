import { expect, test } from "bun:test";
import { loadSetup, prompt, setupNames } from "../../bench/setups.ts";

test("every setup loads, and is told apart only by its own line", async () => {
	expect(setupNames()).toEqual(["bare", "centrs", "networka"]);
	const bare = prompt("Task.", ["r1", "r2"], await loadSetup("bare"), 30);
	for (const name of setupNames()) {
		const setup = await loadSetup(name);
		expect(prompt("Task.", ["r1", "r2"], setup, 30).split("\n").filter((l) => l === "" || l !== setup.prompt)).toEqual(bare.split("\n"));
	}
	expect(loadSetup("no-such-setup")).rejects.toThrow("there is: bare");
});
