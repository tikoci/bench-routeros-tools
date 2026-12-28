import { test } from "bun:test";

const works = process.platform === "linux" && Bun.which("bwrap") !== null && Bun.which("unshare") !== null &&
	Bun.spawnSync(["unshare", "--user", "--map-root-user", "--net", "true"]).success;

/** A test that starts the sandbox. CI must run these. Elsewhere the tools or the permission may be missing. */
export const sandboxTest = test.skipIf(!works && !process.env.CI);
