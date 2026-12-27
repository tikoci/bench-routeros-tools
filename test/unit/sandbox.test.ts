import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectHost, runInSandbox, type SandboxOptions } from "../../bench/sandbox.ts";

const home = await mkdtemp(join(tmpdir(), "bench-test-"));
const router = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("a router\n") });
afterAll(async () => {
	await router.stop(true);
	await rm(home, { recursive: true });
});

async function sandboxed(command: string, change: Partial<SandboxOptions> = {}) {
	const output: string[] = [];
	const result = await runInSandbox({
		routers: { r1: { 80: router.port! } }, allowedHosts: [], home, mounts: [], env: {}, command: ["bash", "-c", command],
		stdin: "", timeoutMs: 20_000, signal: new AbortController().signal, onLine: (line) => output.push(line), ...change,
	});
	return { ...result, output };
}

// CI must run these. Elsewhere the tools or the permission may be missing.
const works = process.platform === "linux" && Bun.which("bwrap") !== null && Bun.spawnSync(["unshare", "--user", "--map-root-user", "--net", "true"]).success;
const sandboxTest = test.skipIf(!works && !process.env.CI);

test("the proxy takes HTTPS connections only", () => {
	expect(connectHost("CONNECT API.example.com:443 HTTP/1.1\r\n\r\n")).toBe("api.example.com");
	expect(connectHost("CONNECT api.example.com:22 HTTP/1.1\r\n\r\n")).toBeUndefined();
	expect(connectHost("GET http://api.example.com/ HTTP/1.1\r\n\r\n")).toBeUndefined();
});

sandboxTest("an agent reaches its routers by name, and nothing else", async () => {
	const { output, refusedHosts } = await sandboxed(`
		curl -sS http://r1/
		curl -sm 5 https://github.com; echo "web $?"
		curl -sm 5 --noproxy '*' http://1.1.1.1; echo "address $?"
		curl -sm 5 http://127.0.0.1:${router.port}; echo "this machine $?"`);
	expect(output).toEqual(["a router", "web 7", "address 7", "this machine 7"]);
	expect(refusedHosts).toEqual(["github.com"]);
});

sandboxTest("an agent can't find this repo or change the system", async () => {
	const { output } = await sandboxed(
		`ls /home; test -e "$REPO" && echo found; grep -caF "$REPO" /proc/1/cmdline; touch /usr/x 2>/dev/null || echo read-only`,
		{ mounts: [{ from: import.meta.dir, to: "/opt/x" }], env: { REPO: import.meta.dir } },
	);
	expect(output).toEqual(["user", "0", "read-only"]);
});

sandboxTest("a time limit ends the agent and everything it started", async () => {
	const marker = `31${Math.floor(Math.random() * 1e6)}`;
	const { timedOut } = await sandboxed(`sleep ${marker} & sleep ${marker}`, { timeoutMs: 1500 });
	expect(timedOut).toBe(true);
	await Bun.sleep(300);
	expect(Bun.spawnSync(["pgrep", "-f", `^sleep ${marker}`]).stdout.toString()).toBe("");
});
