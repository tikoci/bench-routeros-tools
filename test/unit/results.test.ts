import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { report } from "../../bench/report.ts";
import { exhausted, isRejection, newAttempt, type Plan, readSessions, redact, type Session, save, sessionOrder, unfinished } from "../../bench/results.ts";

const dir = await mkdtemp(join(tmpdir(), "bench-test-"));
afterAll(() => rm(dir, { recursive: true }));

const plan: Plan = { scenario: "s", routeros: "7.25.3", agent: "claude", model: "m", effort: "high", minutes: 30, sessions: ["a", "b", "b", "a"], inputs: "", commit: "", created: "" };
const session = (change: Partial<Session>): Session => ({
	setup: "a", outcome: "graded", pass: true, checks: [], started: "", seconds: 60, timedOut: false, models: [], calls: 4, toolCalls: 1,
	rejected: 0, refusedHosts: [], limits: [], versions: {}, finalMessage: "", ...change,
});

test("each round holds every setup once and starts with another one", () => {
	expect(sessionOrder(["a", "b", "c"], 2)).toEqual(["a", "b", "c", "b", "c", "a"]);
});

test("a limit stops a run only when enough is used and it hasn't been reset", () => {
	const limits = [
		{ window: "5 hours", used: 0.8, resetsAt: "2026-01-01T05:00:00Z" },
		{ window: "week", used: 0.79, resetsAt: "2026-01-07T00:00:00Z" },
	] as const;
	expect(exhausted(limits, 0.8, Date.parse("2026-01-01T04:59:00Z")).map((l) => l.window)).toEqual(["5 hours"]);
	expect(exhausted(limits, 0.8, Date.parse("2026-01-01T05:01:00Z"))).toEqual([]);
});

test("only an answer from a router counts as a rejection", () => {
	expect(isRejection({ command: "ssh r1 '/foo'", output: "bad command name foo (line 1 column 2)" })).toBe(true);
	expect(isRejection({ command: "curl -n http://r1/rest/foo", output: '{"detail":"no such command","error":400,"message":"Bad Request"}' })).toBe(true);
	expect(isRejection({ command: "centrs execute r1 /foo --json", output: '"code": "validation/unknown-path"' })).toBe(true);
	expect(isRejection({ command: "ssh r1 /export", output: "# 2026-12-27 by RouterOS 7.25.3" })).toBe(false);
	expect(isRejection({ command: "cat ~/.claude/skills/routeros-tikoci-centrs/SKILL.md; centrs --help", output: "bad command name" })).toBe(false);
	expect(isRejection({ command: "Read {}", output: "failure: x" })).toBe(false);
});

test("secrets are removed, and an empty one doesn't touch the text", () => {
	expect(redact("a key b key", ["key", ""])).toBe("a <redacted> b <redacted>");
});

test("an error or a cut-off attempt runs again beside the old one; any other result stands", async () => {
	const first = await newAttempt(dir, 0, "a");
	await save(join(first, "session.json"), session({ outcome: "error" }));
	await newAttempt(dir, 1, "b"); // cut off: no session.json
	await save(join(await newAttempt(dir, 2, "b"), "session.json"), session({ outcome: "ungradable", pass: false }));
	await save(join(await newAttempt(dir, 3, "a"), "session.json"), session({}));
	expect(unfinished(plan, await readSessions(dir))).toEqual([{ index: 0, setup: "a" }, { index: 1, setup: "b" }]);

	const second = await newAttempt(dir, 0, "a");
	expect(second).not.toBe(first);
	await save(join(second, "session.json"), session({}));
	expect(unfinished(plan, await readSessions(dir))).toEqual([{ index: 1, setup: "b" }]);
	expect(save(join(second, "session.json"), session({}))).rejects.toThrow("EEXIST");
});

test("the report counts errors apart, and an ungradable session as not passed", () => {
	const text = report(plan, [
		{ index: 0, session: session({ outcome: "error", pass: false, seconds: 9999 }) },
		{ index: 0, session: session({ seconds: 60 }) },
		{ index: 3, session: session({ outcome: "ungradable", pass: false, seconds: 120 }) },
	]);
	expect(text).toContain("2 of 4 sessions, 1 more didn't finish");
	expect(text).toContain("| a | 1 of 2 | 1:30 |");
	expect(text).toContain("| b | 0 of 0 | - |");
	expect(text).toContain("| 4 | a | ungradable |");
});
