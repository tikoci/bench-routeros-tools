/** What a tool setup under suites/setups/ has to provide, and what all of them share. */
import { existsSync, readdirSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Mount } from "./sandbox.ts";

export interface Login {
	user: string;
	password: string;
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
	/** What the agent is told about its tools, besides ssh and REST. */
	prompt: string;
	/** A shell command that reads every router with the tool. It must print each router's name. */
	smoke: string;
	/** Matches a command that uses the tool. */
	uses: RegExp;
	/** Install and configure the tool. Returns what to mount and the versions to record. */
	prepare(context: SetupContext): Promise<{ mounts: Mount[]; env: Record<string, string>; versions: Record<string, string> }>;
}

export const SETUPS_DIR = join(import.meta.dir, "..", "suites", "setups");
const TOOLS_DIR = join(import.meta.dir, "..", ".tools");

export function setupNames(): string[] {
	return readdirSync(SETUPS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
}

export async function loadSetup(name: string): Promise<Setup> {
	if (!setupNames().includes(name)) throw new Error(`no setup "${name}"; there is: ${setupNames().join(", ")}`);
	return ((await import(join(SETUPS_DIR, name, "setup.ts"))) as { default: Setup }).default;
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

/**
 * What every setup has: ssh and curl that log in by themselves. A tool is added to
 * these, as it would be on a real workstation.
 */
export async function prepareBase(home: string, logins: SetupContext["logins"], hostKeys: string): Promise<Record<string, string>> {
	const ssh = join(home, ".ssh");
	await mkdir(ssh, { recursive: true, mode: 0o700 });
	await writeFile(join(ssh, "known_hosts"), hostKeys);
	await writeFile(join(ssh, "config"), Object.entries(logins).map(([router, { user }]) => `Host ${router}\n\tUser ${user}\n`).join(""));
	// ssh asks this program for the password, with the question ("quickchr@r1's password:") as its argument.
	await script(join(ssh, "password"), ['case "$1" in', ...Object.entries(logins).map(([router, { password }]) => `*@${router}*) echo '${password}' ;;`), "esac"]);
	await writeFile(join(home, ".netrc"), Object.entries(logins).map(([router, { user, password }]) => `machine ${router} login ${user} password ${password}\n`).join(""), { mode: 0o600 });
	return { SSH_ASKPASS: "/home/user/.ssh/password", SSH_ASKPASS_REQUIRE: "force" };
}

/** Everything the agent is told. */
export function prompt(task: string, routers: readonly string[], setup: Setup, minutes: number): string {
	const first = routers[0] ?? "r1";
	return [
		task.trim(),
		"",
		"---",
		"",
		`You are on a Linux workstation without web access. It reaches ${routers.join(", ")} by name, on their management ports.`,
		`\`ssh ${first} '<RouterOS command>'\` and \`curl -n http://${first}/rest/...\` log in by themselves.`,
		...(setup.prompt === "" ? [] : [setup.prompt]),
		"",
		`Nobody can answer questions. You have ${minutes} minutes. The routers are checked as soon as you finish.`,
		"",
	].join("\n");
}
