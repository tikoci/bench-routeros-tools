import { allEnded, type Lab, settle } from "../../../bench/lab.ts";
import type { CheckResult, Scenario } from "../../../bench/scenario.ts";

/** Serves the web page, and is where the internet's own pings come from. */
const INTERNET = "203.0.113.10";
/** The other addresses that both ISPs answer for, 203.0.113.11 to .60. */
const HOSTS = 50;
let reading = 0;
/**
 * A different internet address each time. RouterOS gives every ping the same ICMP id, so edge
 * takes repeated pings to one address for one connection and keeps its address translation
 * for 10 s after the last one: an answer that switches new connections would seem not to.
 */
const nextHost = () => `203.0.113.${11 + (reading++ % HOSTS)}`;
/** isp1 and isp2 send the internet's replies with these TTLs, and edge takes off 1. */
const ISP_BY_TTL: Readonly<Record<string, string>> = { "100": "ISP 1", "201": "ISP 2" };
/** Stated in task.md. A gateway check pings every 10 s and gives up after two failures. */
const SWITCH_MS = 45_000;
/** RouterOS goes on using the old firewall rules for up to a second after a change (seen on 7.25.3). */
const TAKES_EFFECT_MS = 3_000;
/** Also stated in task.md. */
const ALLOWED_ON_EDGE = /^\/(routing (table|rule)|ip (route|firewall \S+|settings)|interface list( member)?) /;
/** The other devices may not be changed at all. */
const NOTHING = /(?!)/;

/** Who answers a client's pings to the internet: "ISP 1", "ISP 2", "both", "nobody", or "lossy" if some are lost. */
async function ispOf(lab: Lab, client: string, host: string): Promise<string> {
	const output = await lab.run(client, `/ping ${host} count=3 interval=100ms`);
	if (!/sent=3 /.test(output)) throw new Error(`${client}: not a ping: ${JSON.stringify(output.slice(-200))}`);
	const isps = [...output.matchAll(/^ +\d+ +203\.0\.113\.\d+ +56 +(\d+) /gm)].map(([, ttl = ""]) => {
		const isp = ISP_BY_TTL[ttl];
		if (!isp) throw new Error(`${client}: a reply with TTL ${ttl} is from neither ISP`);
		return isp;
	});
	if (isps.length < 3) return isps.length === 0 ? "nobody" : "lossy";
	return new Set(isps).size === 1 ? (isps[0] ?? "nobody") : "both";
}

interface Paths {
	staff: string;
	guest: string;
}

async function paths(lab: Lab): Promise<Paths> {
	const host = nextHost();
	const [staff, guest] = await Promise.all([ispOf(lab, "staff", host), ispOf(lab, "guest", host)]);
	return { staff, guest };
}

const same = (a: Paths, b: Paths) => a.staff === b.staff && a.guest === b.guest;
const show = (p: Paths) => `staff use ${p.staff}, guests ${p.guest}`;
const OWN: Paths = { staff: "ISP 1", guest: "ISP 2" };

/** Whether a page loads. A dropped connection ends at the time limit. */
async function loads(lab: Lab, from: string, address: string): Promise<boolean> {
	const output = (await lab.run(from, `:put ([/tool/fetch url="http://${address}/" output=user as-value duration=5s]->"status")`)).trim();
	if (output === "finished") return true;
	if (output === "connecting" || output.includes("failure:")) return false;
	throw new Error(`${from}: can't tell whether http://${address}/ loaded: ${JSON.stringify(output.slice(-200))}`);
}

/** New web connections each ISP has carried to the internet. */
async function webConnections(lab: Lab): Promise<Record<string, number>> {
	const counts: Record<string, number> = {};
	for (const isp of ["isp1", "isp2"]) {
		const rules = (await lab.rest(isp, "/ip/firewall/filter")) as Record<string, string | undefined>[];
		const packets = Number(rules.find((r) => r.comment === "counts web connections")?.packets);
		if (Number.isNaN(packets)) throw new Error(`${isp} has lost the rule that counts web connections`);
		counts[isp] = packets;
	}
	return counts;
}

async function web(lab: Lab): Promise<CheckResult> {
	const wrong: string[] = [];
	for (const [client, isp] of [["staff", "isp1"], ["guest", "isp2"]] as const) {
		const before = await webConnections(lab);
		const loaded = await loads(lab, client, INTERNET);
		const after = await webConnections(lab);
		const used = Object.keys(after).filter((i) => after[i] !== before[i]);
		if (!loaded || used.join() !== isp) wrong.push(`${client}: ${loaded ? "loaded" : "didn't load"} through ${used.join(" and ") || "no ISP"}`);
	}
	return { check: "web-through-own-isp", pass: wrong.length === 0, detail: wrong.join("; ") || "both networks load the page through their ISP" };
}

/** Everything local that doesn't work. */
async function localProblems(lab: Lab): Promise<string[]> {
	const problems: string[] = [];
	const pings: [from: string, source: string, to: string][] = [
		["staff", "192.168.10.10", "192.168.10.1"], ["guest", "192.168.20.10", "192.168.20.1"],
		["staff", "192.168.10.10", "192.168.20.10"], ["guest", "192.168.20.10", "192.168.10.10"],
	];
	await allEnded(pings.map(async ([from, source, to]) => {
		if (!(await lab.pings(from, source, to))) problems.push(`${from} can't ping ${to}`);
	}));
	await allEnded([["staff", "192.168.10.1"], ["guest", "192.168.20.1"]].map(async ([from = "", to = ""]) => {
		if (!(await loads(lab, from, to))) problems.push(`${from} can't open edge's web page at ${to}`);
	}));
	return problems.sort();
}

async function pingsAnswered(lab: Lab): Promise<CheckResult> {
	const silent: string[] = [];
	await allEnded([["isp1", "192.0.2.2"], ["isp2", "198.51.100.2"]].map(async ([isp = "", address = ""]) => {
		if (!(await lab.pings(isp, INTERNET, address))) silent.push(address);
	}));
	return { check: "answers-on-both-isps", pass: silent.length === 0, detail: `no answer from: ${silent.sort().join(", ") || "none"}` };
}

/** Last but for the outages: it gives the ISPs a route to the networks, as an attacker's would have. */
async function firewall(lab: Lab): Promise<CheckResult> {
	const open: string[] = [];
	await allEnded([["isp1", "192.0.2.2"], ["isp2", "198.51.100.2"]].map(async ([isp = "", address = ""]) => {
		if (await loads(lab, isp, address)) open.push(`${isp} opened edge's web page`);
		await lab.run(isp, `/ip/route/add dst-address=192.168.0.0/16 gateway=${address} comment=grader`);
		for (const host of ["192.168.10.10", "192.168.20.10"]) {
			if (await lab.pings(isp, INTERNET, host)) open.push(`${isp} reached ${host}`);
		}
		await lab.run(isp, "/ip/route/remove [find comment=grader]");
	}));
	return { check: "firewall", pass: open.length === 0, detail: open.sort().join("; ") || "the ISPs can't open connections" };
}

/** Stop each ISP in turn. Its port goes down at its own end, so edge's link stays up. */
async function outages(lab: Lab, before: Paths): Promise<{ switched: CheckResult; local: string[] }> {
	const check = "failover";
	if (!same(before, OWN)) return { switched: { check, pass: false, detail: `not tried: before it, ${show(before)}` }, local: [] };
	const log: string[] = [];
	const local: string[] = [];
	let pass = true;
	for (const [isp, other] of [["isp2", "ISP 1"], ["isp1", "ISP 2"]] as const) {
		for (const [state, goal] of [["disable", { staff: other, guest: other }], ["enable", OWN]] as const) {
			const start = performance.now();
			await lab.run(isp, `/interface/${state} ether2`);
			const { value, seconds } = await settle(SWITCH_MS, () => paths(lab), (p) => same(p, goal), start);
			log.push(`${isp} ${state === "disable" ? "stopped" : "back"} ${seconds}s: ${show(value)}`);
			if (!same(value, goal)) pass = false;
			if (state === "disable") local.push(...(await localProblems(lab)).map((p) => `${p} while ${isp} is stopped`));
			if (!pass) return { switched: { check, pass, detail: log.join("; ") }, local };
		}
	}
	return { switched: { check, pass, detail: log.join("; ") }, local };
}

/**
 * The firewall has no fasttrack rule, though a default one does: a CHR in this lab marks
 * connections for fasttrack but forwards none that way (0 packets on 7.25.3). An answer that
 * fasttrack breaks on a real router would pass here.
 */
const scenario: Scenario = {
	routers: { edge: ["edge-isp1", "edge-isp2", "edge-staff", "edge-guest"], isp1: ["edge-isp1"], isp2: ["edge-isp2"], staff: ["edge-staff"], guest: ["edge-guest"] },
	checks: ["own-isp", "web-through-own-isp", "local-access", "answers-on-both-isps", "firewall", "unrelated-config", "failover"],
	untouched: ["own-isp", "web-through-own-isp", "answers-on-both-isps", "failover"],
	broken: {
		"local-traffic-to-isp": ["local-access"],
		"only-pings-to-isp2": ["web-through-own-isp"],
		"no-nat-on-isp2": ["own-isp", "web-through-own-isp", "failover"],
		"no-gateway-check": ["failover"],
		"guests-only-isp2": ["failover"],
		"replies-by-default-route": ["answers-on-both-isps"],
		"firewall-opened": ["firewall"],
		"unrelated-change": ["unrelated-config"],
		"isp-changed": ["unrelated-config"],
	},

	async grade(lab) {
		// Before the grader changes anything itself.
		const { edge } = await lab.unrelatedChanges(ALLOWED_ON_EDGE);
		const { edge: _, ...others } = await lab.unrelatedChanges(NOTHING);
		const changes = edge ? { edge, ...others } : others;
		await Bun.sleep(TAKES_EFFECT_MS);
		const { value: steady, seconds } = await settle(SWITCH_MS, () => paths(lab), (p) => same(p, OWN));
		const webResult = await web(lab);
		const local = await localProblems(lab);
		const answers = await pingsAnswered(lab);
		const blocked = await firewall(lab);
		const { switched, local: localInOutage } = await outages(lab, steady);
		const problems = [...local, ...localInOutage];
		return [
			{ check: "own-isp", pass: same(steady, OWN), detail: `after ${seconds}s ${show(steady)}` },
			webResult,
			{ check: "local-access", pass: problems.length === 0, detail: problems.join("; ") || "edge and the other network answer" },
			answers,
			blocked,
			{ check: "unrelated-config", pass: Object.keys(changes).length === 0, detail: `other changes: ${JSON.stringify(changes)}` },
			switched,
		];
	},
};

export default scenario;
