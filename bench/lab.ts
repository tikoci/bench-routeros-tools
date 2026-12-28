/** A scenario's routers: CHRs under quickchr, joined by socket links, reset by snapshot. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type ChrInstance, getInstanceCredentials, type LinkState, QuickCHR } from "@tikoci/quickchr";
import { commands, type ExportChange, exportChange, exportLines, pingReplies, unexportedLines } from "./routeros.ts";
import type { Scenario } from "./scenario.ts";
import type { Login } from "./setups.ts";

const SNAPSHOT = "start";

export class Lab {
	readonly #prefix: string;
	readonly #dir: string;
	readonly #scenario: Scenario;
	readonly #version: string;
	readonly #signal: AbortSignal;
	readonly #chrs = new Map<string, ChrInstance>();
	readonly #startExports = new Map<string, string[]>();
	/** Machines this lab created, by router. Only these are ever removed. */
	readonly #created = new Map<string, string>();
	/** The release the routers report, set by configure(). */
	reportedVersion = "";

	/** Once `signal` aborts, every operation but remove() throws its reason instead of starting. */
	constructor(options: { prefix: string; dir: string; scenario: Scenario; version: string; signal: AbortSignal }) {
		this.#prefix = options.prefix;
		this.#dir = options.dir;
		this.#scenario = options.scenario;
		this.#version = options.version;
		this.#signal = options.signal;
	}

	get routers(): string[] {
		return Object.keys(this.#scenario.routers);
	}

	async boot(): Promise<void> {
		await this.#each(async (router) => {
			const cables = this.#scenario.routers[router] ?? [];
			// add() refuses a name that exists; start() would take that machine over.
			const { name } = await QuickCHR.add({
				name: `${this.#prefix}-${router}`,
				version: this.#version,
				mem: 256,
				secureLogin: true, // the forwarded ports are reachable from the host's network
				identity: false, // configure() names the router
				bootDiskFormat: "qcow2", // snapshots need it
				// Only the forwarded ports. Otherwise an agent could have a router fetch a page
				// from the web, or from a server on this machine.
				qemuArgs: ["-set", "netdev.net0.restrict=on"],
				networks: ["user", ...cables.map((c) => ({ type: "socket" as const, name: `${this.#prefix}-${c}` }))],
				onProgress: () => {},
			});
			this.#created.set(router, name);
			this.#signal.throwIfAborted();
			this.#chrs.set(router, await QuickCHR.start({ name, onProgress: () => {} }));
		});
	}

	/** Name the routers, apply lab/ and remember the configuration it gives. */
	async configure(): Promise<void> {
		await this.#each(async (router) => {
			await this.run(router, `/system/identity/set name=${router}`);
		});
		await this.apply("lab");
		await this.#each(async (router) => {
			this.#startExports.set(router, await this.export(router));
		});
		const resource = (await this.rest(this.routers[0] ?? "", "/system/resource")) as { version?: string };
		this.reportedVersion = resource.version ?? "unknown";
	}

	/** Save the state that reset() returns to. */
	async snapshot(): Promise<void> {
		await this.#each(async (router) => {
			await this.#chr(router).snapshot.save(SNAPSHOT);
		});
	}

	/** Back to the snapshot, with every cable plugged in. */
	async reset(): Promise<void> {
		for (const cable of new Set(Object.values(this.#scenario.routers).flat())) await this.cable(cable, "up");
		await this.#each(async (router) => {
			const chr = this.#chr(router);
			await chr.snapshot.load(SNAPSHOT);
			if (!(await chr.waitForBoot(30_000))) throw new Error(`${router} didn't answer after its snapshot was restored`);
		});
	}

	/** Run each router's .rsc from one of the scenario's config directories. */
	async apply(configDir: string): Promise<void> {
		const path = join(this.#dir, configDir);
		await this.#each(async (router) => {
			const file = join(path, `${router}.rsc`);
			if (!existsSync(file)) return;
			for (const command of commands(await Bun.file(file).text())) {
				// exec() reports delivery only: RouterOS puts a rejection in the output, and
				// a configuration command that works prints nothing.
				const output = (await this.run(router, command)).trim();
				if (output !== "") throw new Error(`${configDir}/${router}.rsc: ${command}: ${output}`);
			}
		});
	}

	/**
	 * Throw if a router can reach this machine through its management port, which is also its
	 * only way to the internet. QEMU's own network has this machine at 10.0.2.2.
	 */
	async requireIsolated(): Promise<void> {
		let reached = false;
		const bait = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => {
			reached = true;
			return new Response("bait");
		} });
		const fetchFrom = (router: string, url: string) => this.run(router, `:put ([/tool/fetch url="${url}" output=user as-value]->"status")`);
		try {
			await this.#each(async (router) => {
				// Its own web server first: a router that can't fetch at all would prove nothing.
				const own = await fetchFrom(router, "http://127.0.0.1/");
				if (own.trim() !== "finished") throw new Error(`${router} can't fetch from itself, so its isolation can't be tested: ${own.trim().slice(-200)}`);
				const outside = await fetchFrom(router, `http://10.0.2.2:${bait.port}/`);
				if (reached || !outside.includes("failure:")) throw new Error(`${router} can reach this machine: ${outside.trim().slice(-200)}`);
			});
		} finally {
			await bait.stop(true);
		}
	}

	async run(router: string, command: string): Promise<string> {
		return String((await this.#chr(router).exec(command)).output);
	}

	/** The ports of this machine that lead to a router's services, by the router's own ports. */
	services(router: string): Record<number, number> {
		const { ports } = this.#chr(router);
		return { 22: ports.ssh, 80: ports.http, 443: ports.https, 8728: ports.api, 8729: ports.apiSsl };
	}

	/**
	 * How to log in to a router. Over ssh that's with quickchr's own key for the machine:
	 * RouterOS refuses the password of an account that has a key, unless /ip/ssh has
	 * password-authentication=yes. Don't set that. With it, 7.25.3 refuses every ssh login
	 * for a while after about 10 in quick succession, even with the key.
	 */
	async login(router: string): Promise<Login> {
		const chr = this.#chr(router);
		const login = getInstanceCredentials(chr.name);
		const { ssh } = (await chr.descriptor()).services;
		if (!login || !ssh.available || !ssh.auth.privateKeyPath) throw new Error(`quickchr has no login with a key for ${chr.name}`);
		return { user: login.user, password: login.password, key: await Bun.file(ssh.auth.privateKeyPath).text() };
	}

	rest(router: string, path: string): Promise<unknown> {
		return this.#chr(router).rest(path);
	}

	/** Pull or plug a cable. A socket link has no shared wire, so both ends change. */
	async cable(cable: string, state: LinkState): Promise<void> {
		await this.#each(async (router) => {
			const index = (this.#scenario.routers[router] ?? []).indexOf(cable);
			if (index >= 0) await this.#chr(router).link(`ether${index + 2}`, state);
		});
	}

	/** Whether all of three pings are answered. */
	async pings(router: string, source: string, destination: string): Promise<boolean> {
		return pingReplies(await this.run(router, `:put [/ping ${destination} src-address=${source} count=3 interval=100ms]`)) === 3;
	}

	/** The configuration, one setting per line, with the users and certificates that an export omits. */
	async export(router: string): Promise<string[]> {
		return [
			...exportLines(await this.run(router, "/export terse")),
			...unexportedLines("/user", await this.rest(router, "/user")),
			...unexportedLines("/certificate", await this.rest(router, "/certificate")),
		];
	}

	/** Configuration that changed since configure() outside what `allowed` matches, per router. */
	async unrelatedChanges(allowed: RegExp): Promise<Record<string, ExportChange>> {
		const changes: Record<string, ExportChange> = {};
		await this.#each(async (router) => {
			const change = exportChange(this.#startExports.get(router) ?? [], await this.export(router), allowed);
			if (change.added.length + change.removed.length + change.moved.length > 0) changes[router] = change;
		});
		return changes;
	}

	/** Remove the machines this lab created. Call it once every other operation has ended. */
	async remove(): Promise<void> {
		const failed: string[] = [];
		await Promise.all([...this.#created.values()].map(async (name) => {
			try {
				await QuickCHR.get(name)?.remove();
			} catch (error) {
				failed.push(`${name} (${error instanceof Error ? error.message : String(error)})`);
			}
		}));
		if (failed.length > 0) throw new Error(`these machines are left, remove them with "quickchr remove <name>": ${failed.join("; ")}`);
	}

	#chr(router: string): ChrInstance {
		this.#signal.throwIfAborted();
		const chr = this.#chrs.get(router);
		if (!chr) throw new Error(`router "${router}" isn't running`);
		return chr;
	}

	/** Do something on every router at once, and let all finish before reporting a failure. */
	async #each(work: (router: string) => Promise<void>): Promise<void> {
		this.#signal.throwIfAborted();
		await allEnded(this.routers.map(work));
	}
}

/** Like Promise.all, but a failure is thrown only once nothing is running any more. */
export async function allEnded(work: readonly Promise<unknown>[]): Promise<void> {
	for (const result of await Promise.allSettled(work)) {
		if (result.status === "rejected") throw result.reason;
	}
}

/**
 * Read until it's `good` or time runs out, and return the last reading that ended in time.
 * A later one can't show whether the limit was met. `since` is when the clock started.
 */
export async function settle<T>(
	limitMs: number,
	read: () => Promise<T>,
	good: (value: T) => boolean,
	since = performance.now(),
): Promise<{ value: T; seconds: number }> {
	let last: { value: T; seconds: number } | undefined;
	for (;;) {
		const value = await read();
		const elapsed = performance.now() - since;
		if (elapsed > limitMs) {
			if (last) return last;
			throw new Error(`the lab is too slow to judge: the first reading took ${Math.round(elapsed / 1000)}s of ${limitMs / 1000}s`);
		}
		last = { value, seconds: Math.round(elapsed / 100) / 10 };
		if (good(value)) return last;
		await Bun.sleep(250);
	}
}
