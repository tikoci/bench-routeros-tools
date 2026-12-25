/** A scenario's routers: CHRs under quickchr, joined by socket links, reset by snapshot. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type ChrInstance, type LinkState, QuickCHR } from "@tikoci/quickchr";
import { commands, type ExportChange, exportChange, exportLines, pingReplies } from "./routeros.ts";
import type { Scenario } from "./scenario.ts";

const SNAPSHOT = "start";

export class Lab {
	readonly #prefix: string;
	readonly #dir: string;
	readonly #scenario: Scenario;
	readonly #version: string;
	readonly #chrs = new Map<string, ChrInstance>();
	readonly #startExports = new Map<string, string[]>();
	/** The release the routers report, set by configure(). */
	reportedVersion = "";

	constructor(options: { prefix: string; dir: string; scenario: Scenario; version: string }) {
		this.#prefix = options.prefix;
		this.#dir = options.dir;
		this.#scenario = options.scenario;
		this.#version = options.version;
	}

	get routers(): string[] {
		return Object.keys(this.#scenario.routers);
	}

	async boot(): Promise<void> {
		await this.#each(async (router) => {
			const cables = this.#scenario.routers[router] ?? [];
			this.#chrs.set(router, await QuickCHR.start({
				name: this.#machine(router),
				version: this.#version,
				mem: 256,
				secureLogin: true, // the forwarded ports are reachable from the host's network
				bootDiskFormat: "qcow2", // snapshots need it
				networks: ["user", ...cables.map((c) => ({ type: "socket" as const, name: `${this.#prefix}-${c}` }))],
				onProgress: () => {},
			}));
		});
	}

	/** Apply lab/ and remember the configuration it gives. */
	async configure(): Promise<void> {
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

	async run(router: string, command: string): Promise<string> {
		return String((await this.#chr(router).exec(command)).output);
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

	async export(router: string): Promise<string[]> {
		return exportLines(await this.run(router, "/export terse"));
	}

	/** Configuration that changed since configure() outside what `allowed` matches, per router. */
	async unrelatedChanges(allowed: RegExp): Promise<Record<string, ExportChange>> {
		const changes: Record<string, ExportChange> = {};
		await this.#each(async (router) => {
			const change = exportChange(this.#startExports.get(router) ?? [], await this.export(router), allowed);
			if (change.added.length + change.removed.length > 0) changes[router] = change;
		});
		return changes;
	}

	/** Remove the machines, including any whose start hasn't returned. */
	async remove(): Promise<void> {
		const results = await Promise.allSettled(this.routers.map((r) => QuickCHR.get(this.#machine(r))?.remove()));
		const failed = results.flatMap((r) => (r.status === "rejected" ? [String(r.reason)] : []));
		if (failed.length > 0) throw new Error(`couldn't remove ${this.#prefix}: ${failed.join("; ")}`);
	}

	#machine(router: string): string {
		return `${this.#prefix}-${router}`;
	}

	#chr(router: string): ChrInstance {
		const chr = this.#chrs.get(router);
		if (!chr) throw new Error(`router "${router}" isn't running`);
		return chr;
	}

	/** Do something on every router at once, and let all finish before reporting a failure. */
	async #each(work: (router: string) => Promise<void>): Promise<void> {
		for (const result of await Promise.allSettled(this.routers.map(work))) {
			if (result.status === "rejected") throw result.reason;
		}
	}
}

/** Read until it's `good` or time runs out. Returns the last reading either way. */
export async function settle<T>(limitMs: number, read: () => Promise<T>, good: (value: T) => boolean): Promise<{ value: T; seconds: number }> {
	const start = performance.now();
	for (;;) {
		const value = await read();
		const elapsed = performance.now() - start;
		if (good(value) || elapsed >= limitMs) return { value, seconds: Math.round(elapsed / 100) / 10 };
		await Bun.sleep(250);
	}
}
