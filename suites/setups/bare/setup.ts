import type { Setup } from "../../../bench/setups.ts";

/** Only what every setup has: ssh and REST. */
const setup: Setup = {
	prompt: "",
	smoke: "for r in $ROUTERS; do ssh $r ':put [/system/identity/get name]'; curl -sSfn http://$r/rest/system/identity; done",
	uses: /\b(ssh|curl)\b/,
	prepare: async () => ({ mounts: [], env: {}, versions: {} }),
};

export default setup;
