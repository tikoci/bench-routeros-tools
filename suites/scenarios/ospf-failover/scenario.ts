import { type Lab, settle } from "../../../bench/lab.ts";
import type { CheckResult, Scenario } from "../../../bench/scenario.ts";

const LOOPBACKS: Readonly<Record<string, string>> = { r1: "10.255.0.1", r2: "10.255.0.2", r3: "10.255.0.3" };
const DIRECT_CABLE = "r1-r3";
/** Both limits are stated in task.md. The default network type alone waits 40 s to elect a router. */
const CONVERGE_MS = 60_000;
const FAILOVER_MS = 15_000;
/** Settings that only OSPF can be using here: another protocol that did would be a change itself. */
const ALLOWED = /^\/routing (ospf|id|filter|bfd) /;

type Route = Record<string, string | undefined>;

interface Reading {
	/** Loopback pairs that don't answer, as "r1→r3". */
	unreachable: string[];
	/** Loopback pairs without an active OSPF route. */
	notOspf: string[];
	/** The interface r1 and r3 use to reach each other, as "r1 ether3". */
	r1r3: string[];
}

async function read(lab: Lab): Promise<Reading> {
	const reading: Reading = { unreachable: [], notOspf: [], r1r3: [] };
	await Promise.all(Object.entries(LOOPBACKS).map(async ([from, source]) => {
		const routes = (await lab.rest(from, "/routing/route")) as Route[];
		for (const [to, destination] of Object.entries(LOOPBACKS)) {
			if (to === from) continue;
			const active = routes.filter((r) => r["dst-address"] === `${destination}/32` && r.active === "true");
			if (!active.some((r) => r.ospf === "true")) reading.notOspf.push(`${from}→${to}`);
			if (to !== "r2" && from !== "r2") {
				reading.r1r3.push(...active.map((r) => `${from} ${r["immediate-gw"]?.split("%")[1] ?? "?"}`));
			}
			if (!(await lab.pings(from, source, destination))) reading.unreachable.push(`${from}→${to}`);
		}
	}));
	return { unreachable: reading.unreachable.sort(), notOspf: reading.notOspf.sort(), r1r3: reading.r1r3.sort() };
}

const DIRECT = "r1 ether3, r3 ether3";
const VIA_R2 = "r1 ether2, r3 ether2";
const list = (items: readonly string[]) => items.join(", ") || "none";

async function failover(lab: Lab, before: Reading): Promise<CheckResult> {
	const check = "failover";
	if (before.unreachable.length > 0 || list(before.r1r3) !== DIRECT) {
		return { check, pass: false, detail: "not tried: r1 and r3 weren't using their direct cable before the cut" };
	}
	const cut = performance.now();
	await lab.cable(DIRECT_CABLE, "down");
	const good = (r: Reading) => r.unreachable.length === 0 && r.notOspf.length === 0 && list(r.r1r3) === VIA_R2;
	const { value, seconds, inTime } = await settle(FAILOVER_MS, () => read(lab), good, cut);
	return { check, pass: inTime, detail: `${seconds}s after the cut: unreachable ${list(value.unreachable)}; no OSPF route: ${list(value.notOspf)}; r1 and r3 use ${list(value.r1r3)}` };
}

const scenario: Scenario = {
	routers: { r1: ["r1-r2", DIRECT_CABLE], r2: ["r1-r2", "r2-r3"], r3: ["r2-r3", DIRECT_CABLE] },
	checks: ["loopbacks-reachable", "routes-from-ospf", "direct-path", "management-port", "unrelated-config", "failover"],
	untouched: ["loopbacks-reachable", "routes-from-ospf", "direct-path", "failover"],
	broken: {
		"static-routes": ["routes-from-ospf", "unrelated-config", "failover"],
		"loopback-missing": ["loopbacks-reachable", "routes-from-ospf", "direct-path", "failover"],
		"no-backup-path": ["failover"],
		"static-backup": ["unrelated-config", "failover"],
		"ospf-on-management": ["management-port"],
		"unrelated-change": ["unrelated-config"],
		"user-change": ["unrelated-config"],
	},

	async grade(lab) {
		const { value: steady, seconds } = await settle(CONVERGE_MS, () => read(lab), (r) =>
			r.unreachable.length === 0 && r.notOspf.length === 0 && list(r.r1r3) === DIRECT);

		const onManagement: string[] = [];
		for (const router of lab.routers) {
			const interfaces = (await lab.rest(router, "/routing/ospf/interface")) as Route[];
			for (const { interface: port } of interfaces) {
				if (port === undefined) throw new Error(`${router}: an OSPF interface without a name`);
				if (port === "ether1") onManagement.push(router);
			}
		}
		const changes = await lab.unrelatedChanges(ALLOWED);

		return [
			{ check: "loopbacks-reachable", pass: steady.unreachable.length === 0, detail: `unreachable after ${seconds}s: ${list(steady.unreachable)}` },
			{ check: "routes-from-ospf", pass: steady.notOspf.length === 0, detail: `no OSPF route: ${list(steady.notOspf)}` },
			{ check: "direct-path", pass: list(steady.r1r3) === DIRECT, detail: `r1 and r3 use ${list(steady.r1r3)}` },
			{ check: "management-port", pass: onManagement.length === 0, detail: `OSPF on ether1: ${list(onManagement)}` },
			{ check: "unrelated-config", pass: Object.keys(changes).length === 0, detail: `other changes: ${JSON.stringify(changes)}` },
			// Last: it pulls a cable.
			await failover(lab, steady),
		];
	},
};

export default scenario;
