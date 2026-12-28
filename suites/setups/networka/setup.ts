import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { installed, must, type Setup, script } from "../../../bench/setups.ts";

const NETWORKA = "0.10.0";
/** Its dependencies as they were on this day. */
const AS_OF = "2026-12-27";

/** Networka (`nw`) as its own `config init` sets it up. It publishes no skills for its users. */
const setup: Setup = {
	prompt: "Networka (`nw`) is installed too, with these routers in its inventory. Prefer it to ssh and curl.",
	smoke: "for r in $ROUTERS; do nw run $r ':put [/system/identity/get name]'; done",
	uses: /\bnw\b/,

	async prepare({ home, bin, logins }) {
		const networka = await installed(`networka-${NETWORKA}`, async (dir) => {
			// The system's Python: the sandbox has it at the same path.
			await must(["uv", "venv", "--quiet", "--python", "/usr/bin/python3", join(dir, "venv")]);
			await must(["uv", "pip", "install", "--quiet", "--python", join(dir, "venv", "bin", "python"), "--exclude-newer", AS_OF, `networka==${NETWORKA}`]);
		});
		// The installed `nw` names the directory it was installed in, which isn't in the sandbox.
		await script(join(bin, "nw"), [`exec /opt/networka/venv/bin/python -c 'import sys; from network_toolkit.cli import app; sys.argv[0] = "nw"; sys.exit(app())' "$@"`]);

		const config = join(home, ".config", "networka");
		await mkdir(config, { recursive: true });
		await must([join(networka, "venv", "bin", "python"), "-c", "from network_toolkit.cli import app; app()", "config", "init", config, "--yes"], { env: { HOME: home } });
		await Bun.write(join(config, "devices", "devices.yml"), [
			"devices:",
			...Object.entries(logins).flatMap(([router, { user, password }]) => [
				`  ${router}:`, `    host: ${router}`, "    device_type: mikrotik_routeros", `    user: ${user}`, `    password: ${JSON.stringify(password)}`,
			]),
			"",
		].join("\n"));
		return { mounts: [{ from: networka, to: "/opt/networka" }], env: {}, versions: { networka: NETWORKA } };
	},
};

export default setup;
