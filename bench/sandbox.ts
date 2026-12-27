/**
 * Runs an agent where it can reach the lab's routers and its own model, and nothing else.
 *
 * This repo is public, solutions included, so hiding the files isn't enough: the agent
 * gets no web access either. Linux only (bubblewrap and network namespaces).
 */
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Listener } from "./inside.ts";

/** Where the agent's home directory is, inside. */
export const HOME = "/home/user";
const PROXY_PORT = 3128;

/** Port the agent uses → port on this machine that leads to the same service. */
export type Services = Readonly<Record<number, number>>;

export interface Mount {
	from: string;
	to: string;
}

export interface SandboxOptions {
	/** Router name → its services. The agent reaches each by name, on its usual ports. */
	routers: Readonly<Record<string, Services>>;
	/** Hosts the agent may reach over HTTPS: its model's API. */
	allowedHosts: readonly string[];
	/** Directory on this machine that becomes the agent's home. The agent can write to it. */
	home: string;
	/** Anything else it needs, read-only. */
	mounts: readonly Mount[];
	env: Readonly<Record<string, string>>;
	command: readonly string[];
	stdin: string;
	timeoutMs: number;
	signal: AbortSignal;
	/** Each line of output, as it arrives. */
	onLine: (line: string) => void;
}

export interface SandboxResult {
	exitCode: number;
	timedOut: boolean;
	stderr: string;
	/** Hosts the agent tried to reach and couldn't. */
	refusedHosts: string[];
}

/** The host in an HTTP CONNECT request for port 443, or undefined for any other request. */
export function connectHost(request: string): string | undefined {
	return /^CONNECT ([a-z0-9.-]+):443 HTTP\/1\.[01]\r\n/i.exec(request)?.[1]?.toLowerCase();
}

function joinSockets(a: Socket, b: Socket): void {
	a.pipe(b).pipe(a);
	a.on("error", () => b.destroy());
	b.on("error", () => a.destroy());
}

/** An HTTPS proxy that connects to `allowed` hosts only. */
export function proxy(allowed: readonly string[], onRefused: (host: string) => void): Server {
	return createServer((client) => {
		let request = "";
		client.on("error", () => client.destroy());
		const onData = (data: Buffer) => {
			request += data.toString("latin1");
			if (!request.includes("\r\n\r\n") && request.length < 16_384) return;
			client.off("data", onData);
			client.pause();
			const host = connectHost(request);
			if (host === undefined || !allowed.includes(host)) {
				onRefused(host ?? request.split("\r\n")[0]?.slice(0, 200) ?? "");
				client.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
				return;
			}
			const server = connect(443, host, () => {
				client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
				joinSockets(client, server);
			});
			server.on("error", () => client.destroy());
		};
		client.on("data", onData);
	});
}

const listen = (server: Server, path: string) => new Promise<void>((ready, fail) => {
	server.once("error", fail);
	server.listen(path, ready);
});

/** The address of the n-th router inside the sandbox. */
const address = (index: number) => `127.0.1.${index + 1}`;

export async function runInSandbox(options: SandboxOptions): Promise<SandboxResult> {
	if (process.platform !== "linux") throw new Error("agents run in a Linux sandbox; this is " + process.platform);
	const dir = await mkdtemp(join(tmpdir(), "bench-sandbox-"));
	const servers: Server[] = [];
	const refused = new Set<string>();
	try {
		await chmod(dir, 0o700);
		await Promise.all([mkdir(join(dir, "net")), mkdir(join(dir, "etc"))]);

		const listeners: Listener[] = [{ host: "127.0.0.1", port: PROXY_PORT, socket: "/run/net/proxy" }];
		const web = proxy(options.allowedHosts, (host) => refused.add(host));
		servers.push(web);
		await listen(web, join(dir, "net", "proxy"));
		const names = Object.keys(options.routers);
		for (const [i, name] of names.entries()) {
			for (const [port, outside] of Object.entries(options.routers[name] ?? {})) {
				const socket = `${name}-${port}`;
				const server = createServer((inner) => joinSockets(inner, connect(outside, "127.0.0.1")));
				servers.push(server);
				await listen(server, join(dir, "net", socket));
				listeners.push({ host: address(i), port: Number(port), socket: `/run/net/${socket}` });
			}
		}

		const etc = {
			hosts: ["127.0.0.1 localhost", ...names.map((n, i) => `${address(i)} ${n}`)],
			"nsswitch.conf": ["passwd: files", "group: files", "hosts: files"],
			passwd: [`user:x:1000:1000::${HOME}:/bin/bash`],
			group: ["user:x:1000:"],
		};
		for (const [file, lines] of Object.entries(etc)) await writeFile(join(dir, "etc", file), `${lines.join("\n")}\n`);

		const mounts: Mount[] = [
			{ from: "/usr", to: "/usr" },
			...Object.keys(etc).map((file) => ({ from: join(dir, "etc", file), to: `/etc/${file}` })),
			{ from: join(dir, "net"), to: "/run/net" },
			{ from: process.execPath, to: "/opt/bench/bun" },
			{ from: join(import.meta.dir, "inside.ts"), to: "/opt/bench/inside.ts" },
			...options.mounts,
		];
		const env = {
			HOME,
			USER: "user",
			LANG: "C.UTF-8",
			TERM: "dumb",
			PATH: "/opt/tools/bin:/usr/bin",
			HTTPS_PROXY: `http://127.0.0.1:${PROXY_PORT}`,
			NO_PROXY: ["127.0.0.1", "localhost", ...names].join(","),
			...options.env,
		};
		const bwrap = [
			"--unshare-all", "--share-net", "--unshare-user", "--uid", "1000", "--gid", "1000", "--cap-drop", "ALL",
			"--die-with-parent", "--new-session", "--hostname", "workstation",
			"--symlink", "usr/bin", "/bin", "--symlink", "usr/bin", "/sbin", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
			// Certificates. Which of these exists depends on the distribution.
			...["/etc/ssl", "/etc/ca-certificates", "/etc/pki"].flatMap((path) => ["--ro-bind-try", path, path]),
			"--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
			// The home first: some of the mounts go inside it.
			"--bind", options.home, HOME, "--chdir", `${HOME}/work`,
			...mounts.flatMap(({ from, to }) => ["--ro-bind", from, to]),
		];
		// In a file: the agent can read the arguments of process 1, and these name this repo.
		await writeFile(join(dir, "bwrap"), bwrap.map((argument) => `${argument}\0`).join(""));
		await mkdir(join(options.home, "work"), { recursive: true });

		// The outer namespace has its own empty network. In it, any user may listen on port 22.
		// The shared network in bwrap's arguments is that one, not the machine's.
		const child = Bun.spawn(
			["unshare", "--user", "--map-root-user", "--net", "--kill-child", "--fork", "sh", "-c",
				'ip link set lo up && echo 0 > /proc/sys/net/ipv4/ip_unprivileged_port_start && exec 9<"$0" && exec bwrap --args 9 "$@"', join(dir, "bwrap"),
				"/opt/bench/bun", "/opt/bench/inside.ts", JSON.stringify({ listeners, command: options.command })],
			// Through the environment, not --setenv: arguments are visible to every user in `ps`.
			{ env: { ...env, PATH: `${env.PATH}:/usr/sbin` }, stdin: new Blob([options.stdin]), stdout: "pipe", stderr: "pipe" },
		);
		let timedOut = false;
		const kill = () => child.kill("SIGKILL");
		const timer = setTimeout(() => {
			timedOut = true;
			kill();
		}, options.timeoutMs);
		options.signal.addEventListener("abort", kill);
		if (options.signal.aborted) kill();
		try {
			const stderr = new Response(child.stderr).text();
			const decoder = new TextDecoder();
			let rest = "";
			for await (const chunk of child.stdout) {
				const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
				rest = lines.pop() ?? "";
				for (const line of lines) if (line !== "") options.onLine(line);
			}
			if (rest !== "") options.onLine(rest);
			return { exitCode: await child.exited, timedOut, stderr: await stderr, refusedHosts: [...refused].sort() };
		} finally {
			clearTimeout(timer);
			options.signal.removeEventListener("abort", kill);
			kill();
		}
	} finally {
		for (const server of servers) server.close();
		await rm(dir, { recursive: true, force: true });
	}
}
