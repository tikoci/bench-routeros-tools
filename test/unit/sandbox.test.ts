import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { type AddressInfo, connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bridge, runInSandbox, type SandboxOptions } from "../../bench/sandbox.ts";

const home = await mkdtemp(join(tmpdir(), "bench-test-"));
const router = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => new Response(request.url.endsWith("/big") ? "x".repeat(5_000_000) : "a router\n") });
afterAll(async () => {
	await router.stop(true);
	await rm(home, { recursive: true });
});

async function sandboxed(command: string, change: Partial<SandboxOptions> = {}) {
	const output: string[] = [];
	const result = await runInSandbox({
		routers: { r1: { 80: router.port! } }, home, mounts: [], env: {}, command: ["bash", "-c", command],
		stdin: "", timeoutMs: 20_000, signal: new AbortController().signal, onLine: (line) => output.push(line), ...change,
	});
	return { ...result, output };
}

// CI must run these. Elsewhere the tools or the permission may be missing.
const works = process.platform === "linux" && Bun.which("bwrap") !== null && Bun.spawnSync(["unshare", "--user", "--map-root-user", "--net", "true"]).success;
const sandboxTest = test.skipIf(!works && !process.env.CI);

sandboxTest("an agent reaches its routers and its model by name, and nothing else", async () => {
	const { output } = await sandboxed(`
		curl -sS http://r1/
		curl -sS http://api/x
		curl -sm 5 https://github.com; echo "web $?"
		curl -sm 5 http://1.1.1.1; echo "address $?"
		curl -sm 5 http://127.0.0.1:${router.port}; echo "this machine $?"`, { api: async (request) => new Response(`${new URL(request.url).pathname}\n`) });
	expect(output).toEqual(["a router", "/x", "web 6", "address 7", "this machine 7"]);
});

sandboxTest("a large answer arrives whole", async () => {
	const { output } = await sandboxed("curl -sS http://api/ | wc -c; curl -sS http://r1/big | wc -c", { api: async () => new Response("x".repeat(5_000_000)) });
	expect(output).toEqual(["5000000", "5000000"]);
});

test("a router that keeps its side open doesn't hold a connection past close()", async () => {
	const router = createServer({ allowHalfOpen: true }, (socket) => socket.on("error", () => {}).resume());
	await new Promise<void>((ready) => router.listen(0, "127.0.0.1", ready));
	const bridge = new Bridge((router.address() as AddressInfo).port);
	const path = join(home, "bridge");
	await bridge.listen(path);
	const agent = connect(path);
	agent.on("error", () => {});
	await Bun.sleep(100);
	agent.end();
	await Bun.sleep(100);
	expect(bridge.open).toBeGreaterThan(0); // the case at hand: the router hasn't closed
	bridge.close();
	await Bun.sleep(100);
	expect(bridge.open).toBe(0);
	router.close();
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
