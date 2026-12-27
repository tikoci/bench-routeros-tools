import { expect, test } from "bun:test";
import { join } from "node:path";

test("an existing report is refused before anything boots, and left alone", async () => {
	const report = join(import.meta.dir, "..", "..", "package.json");
	const before = await Bun.file(report).text();
	// The scenario doesn't exist, so nothing can boot even if the report is accepted.
	const run = Bun.spawnSync(["bun", join(import.meta.dir, "..", "..", "bench", "cli.ts"), "check", "no-such-scenario", "--routeros", "7.25.3", "--json", report]);
	expect(run.exitCode).toBe(2);
	expect(run.stderr.toString()).toContain("never overwritten");
	expect(await Bun.file(report).text()).toBe(before);
});
