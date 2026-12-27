import { copyFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import manifest from "./package.json" with { type: "json" };
import { installed, must, type Setup, script } from "../../../bench/setups.ts";

/** The release that the skills are written for. */
const CENTRS = manifest.dependencies["@tikoci/centrs"];
/** A commit of tikoci/routeros-skills. */
const SKILLS = "2edf0cc087a04a84d33aac6667ecb974ed55f4a8";

/** centrs, with the RouterOS skills that tikoci publishes next to it. */
const setup: Setup = {
	prompt: "`centrs` is installed too, with these routers in its address book, and so are skills about RouterOS and centrs. Prefer centrs to ssh and curl.",
	smoke: "for r in $ROUTERS; do centrs execute $r ':put [/system/identity/get name]'; done",
	uses: /\bcentrs\b/,

	async prepare({ home, bin, skillsDir, logins }) {
		// package.json and bun.lock next to this file pin centrs and what it depends on.
		const lock = await Bun.file(join(import.meta.dir, "bun.lock")).text();
		const centrs = await installed(`centrs-${CENTRS}-${Bun.hash(lock).toString(16)}`, async (dir) => {
			for (const file of ["package.json", "bun.lock"]) await copyFile(join(import.meta.dir, file), join(dir, file));
			await must([process.execPath, "install", "--frozen-lockfile"], { cwd: dir });
		});
		const skills = await installed(`routeros-skills-${SKILLS}`, async (dir) => {
			await must(["git", "clone", "--quiet", "https://github.com/tikoci/routeros-skills", dir]);
			await must(["git", "checkout", "--quiet", SKILLS], { cwd: dir });
		});
		await script(join(bin, "centrs"), ['exec /opt/bench/bun /opt/centrs/node_modules/@tikoci/centrs/src/cli.ts "$@"']);

		const book = join(home, ".config", "tikoci", "winbox.cdb");
		await mkdir(join(home, ".config", "tikoci"), { recursive: true });
		const devices = [process.execPath, join(centrs, "node_modules", "@tikoci", "centrs", "src", "cli.ts"), "devices"];
		await must([...devices, "init", "--cdb-file", book], { env: { HOME: home } });
		for (const [router, { user, password }] of Object.entries(logins)) {
			await must([...devices, "add", router, "--user", user, "--password", password, "--cdb-file", book], { env: { HOME: home } });
		}

		const names = (await readdir(skills)).filter((name) => name.startsWith("routeros-"));
		return {
			mounts: [{ from: centrs, to: "/opt/centrs" }, ...names.map((name) => ({ from: join(skills, name), to: join(skillsDir, name) }))],
			env: {},
			versions: { centrs: CENTRS, "routeros-skills": SKILLS },
		};
	},
};

export default setup;
