/** A run's results as Markdown tables. */
import type { Plan, Session } from "./results.ts";

const median = (values: readonly number[]): number => {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = sorted.length / 2;
	return sorted.length % 2 === 1 ? (sorted[Math.floor(middle)] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};
const thousands = (n: number) => `${Math.round(n / 1000)}k`;
const time = (seconds: number) => {
	const whole = Math.round(seconds);
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};
const row = (cells: readonly (string | number)[]) => `| ${cells.join(" | ")} |`;
const table = (head: readonly string[], rows: readonly (string | number)[][]) =>
	[row(head), row(head.map(() => "---")), ...rows.map(row)].join("\n");

const uses = ({ uses }: Session): string =>
	uses ? Object.entries(uses).sort(([, a], [, b]) => b - a).map(([name, n]) => `${name} ${n}`).join(", ") || "none" : "-";

function result(session: Session): string {
	if (session.outcome !== "graded") return session.outcome;
	const failed = session.checks.filter((c) => !c.pass).map((c) => c.check);
	return `${session.pass ? "pass" : `fail: ${failed.join(", ")}`}${session.timedOut ? " (out of time)" : ""}`;
}

export function report(plan: Plan, sessions: readonly { index: number; session: Session }[]): string {
	const finished = sessions.filter((s) => s.session.outcome !== "error").sort((a, b) => a.index - b.index);
	const errors = sessions.length - finished.length;
	const setups = [...new Set(plan.sessions)].sort();
	const typical = (of: readonly Session[], value: (s: Session) => number | undefined, show: (n: number) => string | number) => {
		const values = of.map(value).filter((v) => v !== undefined);
		return values.length === 0 ? "-" : show(median(values));
	};
	const output = (s: Session) => s.tokens?.output;
	const input = (s: Session) => s.tokens && s.tokens.input + s.tokens.cacheRead + s.tokens.cacheWrite;

	return [
		`${plan.scenario} on RouterOS ${plan.routeros}, ${plan.agent} with ${plan.model} (${plan.effort} effort), ${finished.length} of ${plan.sessions.length} sessions${errors > 0 ? `, ${errors} more didn't finish and were left out` : ""}.`,
		"",
		"Per setup, with medians of the graded sessions:",
		"",
		table(["Setup", "Passed", "Unclear", "Time", "Commands", "Rejected", "Output tokens", "Input tokens"], setups.map((setup) => {
			const all = finished.map((s) => s.session).filter((s) => s.setup === setup);
			const own = all.filter((s) => s.outcome === "graded");
			return [setup, `${own.filter((s) => s.pass).length} of ${own.length}`, all.length - own.length, typical(own, (s) => s.seconds, time), typical(own, (s) => s.calls, String), typical(own, (s) => s.rejected, String), typical(own, output, thousands), typical(own, input, thousands)];
		})),
		"",
		"Each session:",
		"",
		table(["#", "Setup", "Result", "Time", "Commands", "Router tools run", "Rejected", "Output tokens"], finished.map(({ index, session: s }) =>
			[index + 1, s.setup, result(s), time(s.seconds), s.calls, uses(s), s.rejected, s.tokens ? thousands(s.tokens.output) : "-"])),
	].join("\n");
}
