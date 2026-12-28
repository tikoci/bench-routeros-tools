import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInSandbox } from "../../bench/sandbox.ts";
import { command, countBase, installed, loadSetup, prompt, readUses, setupNames, USES } from "../../bench/setups.ts";
import { sandboxTest } from "./sandbox-test.ts";

test("every setup loads, and is told apart only by its own line", async () => {
	expect(setupNames()).toEqual(["bare", "centrs", "networka"]);
	const bare = prompt("Task.", ["r1", "r2"], await loadSetup("bare"), { minutes: 30, strict: false });
	for (const name of setupNames()) {
		const setup = await loadSetup(name);
		expect(prompt("Task.", ["r1", "r2"], setup, { minutes: 30, strict: false }).split("\n").filter((l) => setup.prompt === "" || !l.startsWith(setup.prompt))).toEqual(bare.split("\n"));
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

test("a strict setup is the same tool without a word of how to use ssh", async () => {
	const told = prompt("Task.", ["r1"], await loadSetup("networka-only"), { minutes: 30, strict: true });
	expect(told).toContain("Networka (`nw`) is installed, with these routers in its inventory. ssh and curl aren't installed.");
	expect(told).not.toContain("ssh r1");
	expect(loadSetup("bare-only")).rejects.toThrow("adds no tool");
});

sandboxTest("commands are counted once, and a strict setup keeps ssh for its tool", async () => {
	const dir = await mkdtemp(join(tmpdir(), "bench-test-"));
	try {
		const run = async (strict: boolean, line: string) => {
			const [home, bin, system, uses] = ["home", "bin", "system", "uses"].map((n) => join(dir, `${strict}-${n}`)) as [string, string, string, string];
			await Promise.all([mkdir(home), mkdir(bin), mkdir(system), writeFile(uses, "")]);
			await command(bin, "tool", 'exec ssh -V "$@"');
			const lines: string[] = [];
			const mounts = [{ from: bin, to: "/opt/tools/bin" }, { from: uses, to: USES, writable: true }, ...(await countBase(system, strict))];
			await runInSandbox({ routers: {}, home, mounts, env: {}, command: ["bash", "-c", line], stdin: "", timeoutMs: 20_000, signal: new AbortController().signal, onLine: (l) => lines.push(l) });
			return { output: lines.join("\n"), uses: await readUses(uses, "tool") };
		};
		// The second curl's argument only mentions --help, and the agent can write to the file.
		const line = `exec 2>&1; ssh -V; tool; tool --help &>/dev/null; curl --version | head -1; curl -s "file:///a --help b"; echo '| made up |' >> ${USES}`;
		const normal = await run(false, line);
		expect(normal.output.match(/OpenSSH/g)).toHaveLength(2);
		expect(normal.uses).toEqual({ ssh: 1, tool: 1, curl: 2 });
		const strict = await run(true, line);
		expect(strict.output.match(/OpenSSH/g)).toHaveLength(1);
		expect(strict.output.match(/(ssh|curl): command not found/g)).toHaveLength(3);
		expect(strict.uses).toEqual({ tool: 1 });
		expect(await readUses(join(dir, "missing"), "tool")).toBeUndefined();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
