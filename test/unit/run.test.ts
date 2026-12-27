import { expect, test } from "bun:test";
import { judge } from "../../bench/run.ts";

const ended = { finished: false };
const working = { answered: 3, failure: undefined };

test("only a failing API makes a session run again", () => {
	expect(judge({ transcript: { finished: true }, timedOut: false, relay: working }).outcome).toBe("graded");
	expect(judge({ transcript: ended, timedOut: true, relay: working }).outcome).toBe("graded");
	expect(judge({ transcript: ended, timedOut: false, relay: working }).outcome).toBe("unclear");
	expect(judge({ transcript: { finished: false, error: "too long" }, timedOut: false, relay: working })).toEqual({ outcome: "unclear", error: "the agent ended early: too long" });
	expect(judge({ transcript: ended, timedOut: true, relay: { answered: 3, failure: "429" } })).toEqual({ outcome: "error", error: "429" });
	expect(judge({ transcript: ended, timedOut: false, relay: { answered: 0, failure: undefined } }).outcome).toBe("error");
});
