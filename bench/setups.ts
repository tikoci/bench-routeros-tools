/** What a tool setup under suites/setups/ has to provide, and what all of them share. */
import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdir, mkdtemp, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Mount } from "./sandbox.ts";

export interface Login {
	user: string;
	/** For REST and the API. */
	password: string;
	/** The private key for ssh, which doesn't take the password. */
	key: string;
}

/**
 * What may not appear in a published file: the password, also as `curl -v` shows it, and the
 * key, also as `base64` prints it. By line, since other text may be printed in between.
 */
export function secrets({ user, password, key }: Login): string[] {
	const lines = [...key.split("\n"), ...(Buffer.from(key).toString("base64").match(/.{1,76}/g) ?? [])];
	return [password, Buffer.from(`${user}:${password}`).toString("base64"), ...lines.filter((line) => line.length >= 16 && !line.startsWith("-----"))];
}

export interface SetupContext {
	/** The agent's home directory, on this machine. */
	home: string;
	/** Directory for commands the agent can run, on this machine. */
	bin: string;
	/** Where the agent looks for skills, inside the sandbox. */
	skillsDir: string;
	/** Each router's login. The names resolve inside the sandbox. */
	logins: Readonly<Record<string, Login>>;
}

export interface Setup {
	/** The command that this setup adds to ssh and curl, if any. */
	tool?: string;
	/** What the agent is told about that tool, or about anything else that this setup adds. */
	prompt: string;
	/** A shell command that reads every router with the tool. It must print each router's name. */
	smoke: string;
	/** Install and configure the tool. Returns what to mount and the versions to record. */
	prepare(context: SetupContext): Promise<{ mounts: Mount[]; env: Record<string, string>; versions: Record<string, string> }>;
}

export const SETUPS_DIR = join(import.meta.dir, "..", "suites", "setups");
const TOOLS_DIR = join(import.meta.dir, "..", ".tools");

export function setupNames(): string[] {
	return readdirSync(SETUPS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

/** Ends the name of a setup's strict version, in which the agent has the tool but not ssh and curl. */
const ONLY = "-only";
export const isStrict = (name: string): boolean => name.endsWith(ONLY);

export async function loadSetup(name: string): Promise<Setup> {
	const folder = isStrict(name) ? name.slice(0, -ONLY.length) : name;
	if (!setupNames().includes(folder)) throw new Error(`no setup "${name}"; there is: ${setupNames().join(", ")}`);
	const setup = ((await import(join(SETUPS_DIR, folder, "setup.ts"))) as { default: Setup }).default;
	if (isStrict(name) && !setup.tool) throw new Error(`there is no "${name}": the ${folder} setup adds no tool`);
	return setup;
}

/** A directory of .tools/ that `build` fills once. `name` has to include the version. */
export async function installed(name: string, build: (dir: string) => Promise<void>): Promise<string> {
	const target = join(TOOLS_DIR, name);
	if (existsSync(target)) return target;
	await mkdir(TOOLS_DIR, { recursive: true });
	const dir = await mkdtemp(join(TOOLS_DIR, "tmp-"));
	try {
		await build(dir);
		await rename(dir, target);
	} catch (error) {
		await rm(dir, { recursive: true, force: true });
		// Another run may have built the same tool meanwhile. Then its copy is the one to use.
		const { code } = error as NodeJS.ErrnoException;
		if (!["ENOTEMPTY", "EEXIST"].includes(code ?? "") || !existsSync(target)) throw error;
	}
	return target;
}

/** Run a command on this machine and throw unless it works. */
export async function must(command: readonly string[], options: { cwd?: string; env?: Record<string, string> } = {}): Promise<string> {
	const child = Bun.spawn([...command], { cwd: options.cwd ?? process.cwd(), env: { ...process.env, ...options.env }, stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	if (code !== 0) throw new Error(`${command.slice(0, 3).join(" ")}… failed: ${(err || out).trim().slice(-500)}`);
	return out;
}

export async function script(path: string, lines: readonly string[]): Promise<void> {
	await writeFile(path, `${["#!/bin/sh", ...lines].join("\n")}\n`);
	await chmod(path, 0o755);
}

/** Where the commands below note their uses, inside the sandbox. */
export const USES = "/run/uses";
/** The system's own ways to reach a router. */
const SYSTEM: readonly string[] = ["ssh", "curl", "wget"];
/** Set for whatever a counted command starts, such as the ssh that Networka runs. */
const INSIDE = "INSIDE_A_TOOL";

/**
 * Lines for the start of a command's script: they note its name in USES, unless another
 * counted command started it or it was only asked for help. A failure to note it changes
 * nothing for the caller.
 */
const counted = (name: string): string[] => [
	`skip="\${${INSIDE}-}"`,
	// Only as the first or last argument. Elsewhere it may be data, or a command for a router.
	'last=; for last in "$@"; do :; done',
	`for arg in "\${1-}" "$last"; do case "$arg" in --help|-h) skip=1 ;; esac; done`,
	`[ -n "$skip" ] || { echo ${name} >> ${USES}; } 2>/dev/null || :`,
	`export ${INSIDE}=1`,
];

/** Add a tool's command, counted. `line` runs it. */
export async function command(bin: string, name: string, line: string): Promise<void> {
	await script(join(bin, name), [...counted(name), line]);
}

/**
 * Put a counted script in place of each of the system's own ways to reach a router. If
 * `strict`, only a tool can still run them.
 */
export async function countBase(dir: string, strict: boolean, system = "/usr/bin"): Promise<Mount[]> {
	const mounts: Mount[] = [];
	for (const name of SYSTEM) {
		if (!existsSync(join(system, name))) continue;
		// Some systems have a link here, such as wget to wget2, and nothing can be mounted on a link.
		const path = await realpath(join(system, name));
		await script(join(dir, name), [
			...(strict ? [`[ -n "\${${INSIDE}-}" ] || { echo "${name}: command not found" >&2; exit 127; }`] : counted(name)),
			`exec /opt/system/${name} "$@"`,
		]);
		// The real one first: the second mount hides it at its own path.
		mounts.push({ from: path, to: `/opt/system/${name}` }, { from: join(dir, name), to: path });
	}
	return mounts;
}

/**
 * How often each command was used, from the file at `path` that was USES in the sandbox. The
 * agent can write to it. So any other text is left out, and a file that can't be read gives
 * undefined instead of ending the run. Uses that an agent makes up still count.
 */
export async function readUses(path: string, tool?: string): Promise<Record<string, number> | undefined> {
	let text: string;
	try {
		text = await Bun.file(path).slice(0, 1_000_000).text();
	} catch {
		return undefined;
	}
	const uses: Record<string, number> = {};
	for (const name of text.split("\n")) {
		if (name === tool || SYSTEM.includes(name)) uses[name] = (uses[name] ?? 0) + 1;
	}
	return uses;
}

/**
 * What every setup has: ssh and curl that log in by themselves. A tool is added to
 * these, as it would be on a real workstation.
 */
export async function prepareBase(home: string, logins: SetupContext["logins"], hostKeys: string): Promise<void> {
	const ssh = join(home, ".ssh");
	await mkdir(join(ssh, "keys"), { recursive: true, mode: 0o700 });
	await writeFile(join(ssh, "known_hosts"), hostKeys);
	await writeFile(join(ssh, "config"), Object.entries(logins).map(([router, { user }]) => `Host ${router}\n\tUser ${user}\n\tIdentityFile ~/.ssh/keys/${router}\n`).join(""));
	for (const [router, { key }] of Object.entries(logins)) await writeFile(join(ssh, "keys", router), key, { mode: 0o600 });
	await writeFile(join(home, ".netrc"), Object.entries(logins).map(([router, { user, password }]) => `machine ${router} login ${user} password ${password}\n`).join(""), { mode: 0o600 });
}

/** Everything the agent is told. */
export function prompt(task: string, routers: readonly string[], setup: Setup, options: { minutes: number; strict: boolean }): string {
	const first = routers[0] ?? "r1";
	return [
		task.trim(),
		"",
		"---",
		"",
		`You are on a Linux workstation without web access. It reaches ${routers.join(", ")} by name, on their management ports.`,
		...(options.strict ? [] : [`\`ssh ${first} '<RouterOS command>'\` and \`curl -n http://${first}/rest/...\` log in by themselves.`]),
		...(setup.tool ? [`${setup.prompt} ${options.strict ? `Reach the routers only with ${setup.tool}: ssh and curl aren't installed.` : `Prefer ${setup.tool} to ssh and curl.`}`] : setup.prompt ? [setup.prompt] : []),
		"",
		`Nobody can answer questions. You have ${options.minutes} minutes. The routers are checked as soon as you finish.`,
		"",
	].join("\n");
}
