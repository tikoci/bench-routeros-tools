import { join } from "node:path";
import type { Setup } from "../../../bench/setups.ts";
import bare from "../bare/setup.ts";

const SKILL = "routeros-wan-failover";

/** The bare setup plus one page of knowledge, to measure what that page changes. */
const setup: Setup = {
	...bare,
	prompt: "A skill about RouterOS failover is installed.",
	prepare: async ({ skillsDir }) => ({ mounts: [{ from: join(import.meta.dir, SKILL), to: join(skillsDir, SKILL) }], env: {}, versions: {} }),
};

export default setup;
