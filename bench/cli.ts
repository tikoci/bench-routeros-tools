#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { CHANNELS, type Channel, QuickCHR, resolveVersion } from "@tikoci/quickchr";
import { type CaseReport, checkScenario } from "./check.ts";
import { loadScenario, scenarioNames } from "./scenario.ts";

const USAGE = `Usage: bun run bench check [scenario…] [options]

Prove that each scenario's grader works: the solution and every alternative pass,
and the untouched lab and every broken variant fail the checks they should. Boots CHRs; calls no model.

  --routeros <v>  channel or version (default: $BENCH_ROUTEROS, else stable)
  --labs <n>      copies of the lab to run at once (default 2; more is limited by disk speed)
  --json <file>   also write the full result to a new file

Exit code: 0 as expected, 1 a grader is wrong, 2 a lab broke or the command is invalid.`;

function printCase(report: CaseReport): void {
	const mark = { "as expected": "ok   ", wrong: "WRONG", error: "ERROR" }[report.verdict];
	const failed = report.checks.filter((c) => !c.pass).map((c) => c.check);
	console.log(`${mark} ${report.case} (${report.seconds}s) fails: ${failed.join(", ") || "none"}`);
	for (const problem of report.problems) console.log(`      ${problem}`);
}

async function main(): Promise<number> {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		options: {
			routeros: { type: "string", default: Bun.env.BENCH_ROUTEROS ?? "stable" },
			labs: { type: "string", default: "2" },
			json: { type: "string" },
			help: { type: "boolean", short: "h", default: false },
		},
	});
	const [command, ...names] = positionals;
	if (values.help) {
		console.log(USAGE);
		return 0;
	}
	const labs = Number(values.labs);
	if (command !== "check" || !Number.isInteger(labs) || labs < 1) {
		console.error(USAGE);
		return 2;
	}

	if (values.json && existsSync(values.json)) throw new Error(`${values.json} exists; results are never overwritten`);

	const prefix = `bench-${crypto.randomUUID().slice(0, 8)}`;
	const stop = new AbortController();
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.on(signal, () => {
			if (stop.signal.aborted) {
				let left = "";
				try {
					left = QuickCHR.list().map((m) => m.name).filter((n) => n.startsWith(prefix)).join(", ");
				} catch {
					// Quit all the same: the name pattern below covers them.
				}
				console.error(`bench: quit without cleaning up. Left: every machine named ${prefix}-…${left && ` (now ${left})`}. Remove each with "quickchr remove <name>".`);
				process.exit(130);
			}
			console.error("bench: stopping; the machines are removed once a boot or snapshot under way has ended (again to quit at once)");
			stop.abort(new Error("stopped"));
		});
	}

	const isChannel = (v: string): v is Channel => (CHANNELS as readonly string[]).includes(v);
	const version = isChannel(values.routeros) ? await resolveVersion(values.routeros) : values.routeros;
	const reports = [];
	for (const name of names.length > 0 ? names : scenarioNames()) {
		const { dir, scenario } = await loadScenario(name);
		console.log(`${name} on RouterOS ${version}`);
		reports.push(await checkScenario({ name, dir, scenario, version, prefix, labs, signal: stop.signal, onCase: printCase, onProgress: (m) => console.log(m) }));
	}
	if (values.json) await writeFile(values.json, `${JSON.stringify(reports, null, "\t")}\n`, { flag: "wx" });

	const verdicts = reports.flatMap((r) => r.cases.map((c) => c.verdict));
	if (verdicts.includes("error")) return 2;
	return verdicts.includes("wrong") ? 1 : 0;
}

try {
	process.exitCode = await main();
} catch (error) {
	console.error(`bench: ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 2;
}
