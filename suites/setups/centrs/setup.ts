import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { installed, must, type Setup, script } from "../../../bench/setups.ts";

/** The release that the skills are written for. */
const CENTRS = "0.1.10";
/** A commit of tikoci/routeros-skills. */
const SKILLS = "2edf0cc087a04a84d33aac6667ecb974ed55f4a8";

/** centrs, with the RouterOS skills that tikoci publishes next to it. */
const setup: Setup = {
	prompt: "`centrs` is installed too, with these routers in its address book, and so are skills about RouterOS and centrs. Prefer centrs to ssh and curl.",
	smoke: "for r in $ROUTERS; do centrs execute $r ':put [/system/identity/get name]'; done",
	uses: /\bcentrs\b/,

	async prepare({ home, bin, skillsDir, logins }) {
		const centrs = await installed(`centrs-${CENTRS}`, async (dir) => {
			await Bun.write(join(dir, "package.json"), "{}");
			await must([process.execPath, "add", "--exact", `@tikoci/centrs@${CENTRS}`], { cwd: dir });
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
