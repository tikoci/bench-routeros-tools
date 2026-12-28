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
/** Where the agent reaches its model, inside. */
export const API = "http://api";
const CONNECT_MS = 10_000;

/** Port the agent uses → port on this machine that leads to the same service. */
export type Services = Readonly<Record<number, number>>;

export interface Mount {
	from: string;
	to: string;
	/** Read-only unless this is set. */
	writable?: boolean;
}

export interface SandboxOptions {
	/** Router name → its services. The agent reaches each by name, on its usual ports. */
	routers: Readonly<Record<string, Services>>;
	/** Answers the agent's requests to API. Without it, there is no such host. */
	api?: ((request: Request) => Promise<Response>) | undefined;
	/** Directory on this machine that becomes the agent's home. The agent can write to it. */
	home: string;
	/** Anything else it needs. */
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
}

/** Hands each connection to a port of this machine. close() also ends the open ones. */
export class Bridge {
	readonly #server: Server;
	readonly #open = new Set<Socket>();

	constructor(port: number) {
		this.#server = createServer((inner) => {
			const outer = connect(port, "127.0.0.1");
			const timer = setTimeout(() => outer.destroy(), CONNECT_MS);
			outer.once("connect", () => clearTimeout(timer));
			for (const [socket, other] of [[inner, outer], [outer, inner]] as const) {
				this.#open.add(socket);
				socket.on("error", () => socket.destroy());
				socket.on("close", () => {
					clearTimeout(timer);
					this.#open.delete(socket);
					// After a proper end, pipe() ends the other side once everything is written.
					if (!socket.readableEnded) other.destroy();
				});
			}
			inner.pipe(outer).pipe(inner);
		});
	}

	/** Sockets that are open now, two per connection. */
	get open(): number {
		return this.#open.size;
	}

	listen(path: string): Promise<void> {
		return new Promise((ready, fail) => {
			this.#server.once("error", fail);
			this.#server.listen(path, ready);
		});
	}

	close(): void {
		this.#server.close();
		for (const socket of this.#open) socket.destroy();
	}
}

/** The address of the n-th router inside the sandbox. */
const address = (index: number) => `127.0.1.${index + 1}`;
const API_ADDRESS = "127.0.0.2";

export async function runInSandbox(options: SandboxOptions): Promise<SandboxResult> {
	if (process.platform !== "linux") throw new Error("agents run in a Linux sandbox; this is " + process.platform);
	const dir = await mkdtemp(join(tmpdir(), "bench-sandbox-"));
	const bridges: Bridge[] = [];
	let api: Bun.Server<undefined> | undefined;
	try {
		await chmod(dir, 0o700);
		await Promise.all([mkdir(join(dir, "net")), mkdir(join(dir, "etc"))]);

		const listeners: Listener[] = [];
		if (options.api) {
			// A model may think for minutes before the first byte: no idle timeout.
			api = Bun.serve({ unix: join(dir, "net", "api"), fetch: options.api, idleTimeout: 0 });
			listeners.push({ host: API_ADDRESS, port: 80, socket: "/run/net/api" });
		}
		const names = Object.keys(options.routers);
		for (const [i, name] of names.entries()) {
			for (const [port, outside] of Object.entries(options.routers[name] ?? {})) {
				const socket = `${name}-${port}`;
				const bridge = new Bridge(outside);
				bridges.push(bridge);
				await bridge.listen(join(dir, "net", socket));
				listeners.push({ host: address(i), port: Number(port), socket: `/run/net/${socket}` });
			}
		}

		const etc = {
			hosts: ["127.0.0.1 localhost", ...(options.api ? [`${API_ADDRESS} api`] : []), ...names.map((n, i) => `${address(i)} ${n}`)],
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
			...mounts.flatMap(({ from, to, writable }) => [writable ? "--bind" : "--ro-bind", from, to]),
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
			return { exitCode: await child.exited, timedOut, stderr: await stderr };
		} finally {
			clearTimeout(timer);
			options.signal.removeEventListener("abort", kill);
			kill();
		}
	} finally {
		for (const bridge of bridges) bridge.close();
		await api?.stop(true);
		await rm(dir, { recursive: true, force: true });
	}
}
