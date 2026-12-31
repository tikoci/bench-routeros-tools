import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { redact } from "../../bench/results.ts";
import { runInSandbox } from "../../bench/sandbox.ts";
import { command, countBase, installed, loadSetup, prepareBase, prompt, readUses, secrets, setupNames, USES } from "../../bench/setups.ts";
import { sandboxTest } from "./sandbox-test.ts";

test("every setup loads, and is told apart only by its own line", async () => {
	expect(setupNames()).toEqual(["bare", "centrs", "failover-skill", "networka"]);
	const bare = prompt("Task.", ["r1", "r2"], await loadSetup("bare"), { minutes: 30, strict: false });
	for (const name of setupNames()) {
		const setup = await loadSetup(name);
		expect(prompt("Task.", ["r1", "r2"], setup, { minutes: 30, strict: false }).split("\n").filter((l) => setup.prompt === "" || !l.startsWith(setup.prompt))).toEqual(bare.split("\n"));
	}
	// It has no tool, so nothing may tell the agent to prefer one.
	expect(prompt("Task.", ["r1"], await loadSetup("failover-skill"), { minutes: 30, strict: false })).toContain("\nA skill about RouterOS failover is installed.\n");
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

test("ssh gets each router's own key, and no line of a key is published", async () => {
	const home = await mkdtemp(join(tmpdir(), "bench-test-"));
	try {
		const body = ["A".repeat(70), "B".repeat(70), "C".repeat(20)];
		const login = { user: "u", password: "secret-password", key: ["-----BEGIN OPENSSH PRIVATE KEY-----", ...body, "-----END OPENSSH PRIVATE KEY-----", ""].join("\n") };
		await prepareBase(home, { r1: login, r2: { ...login, key: "other\n" } }, "");
		expect(await Bun.file(join(home, ".ssh", "keys", "r1")).text()).toBe(login.key);
		expect((await stat(join(home, ".ssh", "keys", "r1"))).mode & 0o777).toBe(0o600);
		expect(await Bun.file(join(home, ".ssh", "config")).text()).toContain("Host r2\n\tUser u\n\tIdentityFile ~/.ssh/keys/r2\n");
		// As a transcript would have it: JSON, with line numbers from the agent's tool.
		const shown = redact(JSON.stringify(login.key.split("\n").map((l, i) => `${i} ${l}`).join("\n") + login.password), secrets(login));
		for (const secret of [...body, login.password]) expect(shown).not.toContain(secret);
		// What `curl -v` and `base64` print.
		const header = Buffer.from(`${login.user}:${login.password}`).toString("base64");
		expect(redact(`> Authorization: Basic ${header}`, secrets(login))).toBe("> Authorization: Basic <redacted>");
		const encoded = Buffer.from(login.key).toString("base64");
		for (const text of [encoded, encoded.replace(/.{76}/g, "$&\n")]) expect(redact(text, secrets(login)).replace(/<redacted>|\n/g, "").length).toBeLessThan(16);
	} finally {
		await rm(home, { recursive: true });
	}
});

test("a strict setup is the same tool without a word of how to use ssh", async () => {
	const told = prompt("Task.", ["r1"], await loadSetup("networka-only"), { minutes: 30, strict: true });
	expect(told).toContain("Networka (`nw`) is installed, with these routers in its inventory. Reach the routers only with nw: ssh and curl aren't installed.");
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
		// The second curl has --help only as data, and the agent can write to the file.
		const line = `exec 2>&1; ssh -V; tool; tool --help &>/dev/null; tool sub -h &>/dev/null; curl --version | head -1; curl -s --data --help "file:///a --help b"; echo '| made up |' >> ${USES}`;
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

sandboxTest("a command works when its use can't be noted", async () => {
	const dir = await mkdtemp(join(tmpdir(), "bench-test-"));
	try {
		const lines: string[] = [];
		const ran = await runInSandbox({
			routers: {}, home: dir, mounts: await countBase(dir, false), env: {}, command: ["bash", "-c", "set -eu; export SHELLOPTS; mkdir -p /run/uses 2>/dev/null; curl --version | head -1"],
			stdin: "", timeoutMs: 20_000, signal: new AbortController().signal, onLine: (l) => lines.push(l),
		});
		expect({ out: lines.join("\n").slice(0, 5), err: ran.stderr }).toEqual({ out: "curl ", err: "" });
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("a system command that is a link is replaced where the link leads", async () => {
	const dir = await mkdtemp(join(tmpdir(), "bench-test-"));
	try {
		await writeFile(join(dir, "wget2"), "");
		await symlink("wget2", join(dir, "wget"));
		const real = await realpath(join(dir, "wget2"));
		expect(await countBase(dir, false, dir)).toEqual([{ from: real, to: "/opt/system/wget" }, { from: join(dir, "wget"), to: real }]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
