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

/**
 * Every internet address that a network reaches through the wrong ISP. A route that pins a
 * probed host to one ISP can catch the clients' traffic to that host too.
 */
async function strays(lab: Lab): Promise<string[]> {
	const wrong: string[] = [];
	await allEnded((["staff", "guest"] as const).map(async (client) => {
		// In parts, since quickchr ends a command after 10 s.
		for (const [first, last] of [[10, 26], [27, 43], [44, 60]] as const) {
			const output = await lab.run(client, `:for i from=${first} to=${last} do={/ping "203.0.113.$i" count=1 interval=100ms}`);
			for (let i = first; i <= last; i++) {
				const host = `203.0.113.${i}`;
				const ttl = output.match(new RegExp(`^ +0 +${host.replaceAll(".", "\\.")} +56 +(\\d+) `, "m"))?.[1];
				if (ttl !== undefined && ISP_BY_TTL[ttl] === OWN[client]) continue;
				// One ping can get lost on a busy machine.
				const isp = await ispOf(lab, client, host);
				if (isp !== OWN[client]) wrong.push(`${client} reach ${host} through ${isp}`);
			}
		}
	}));
	return wrong.sort();
}

/** Whether a page loads. A dropped connection ends at the time limit. */
async function loads(lab: Lab, from: string, address: string, seconds = 5): Promise<boolean> {
	const output = (await lab.run(from, `:put ([/tool/fetch url="http://${address}/" output=user as-value duration=${seconds}s]->"status")`)).trim();
	if (output === "finished") return true;
	if (output === "connecting" || output.includes("failure:")) return false;
	throw new Error(`${from}: can't tell whether http://${address}/ loaded: ${JSON.stringify(output.slice(-200))}`);
}

/** The packets that a rule of the lab's own has counted. */
async function counted(lab: Lab, router: string, comment: string): Promise<number> {
	const rules = (await lab.rest(router, "/ip/firewall/filter")) as Record<string, string | undefined>[];
	const packets = Number(rules.find((r) => r.comment === comment)?.packets);
	if (Number.isNaN(packets)) throw new Error(`${router} has lost the rule that ${comment}`);
	return packets;
}

/** What's wrong with how each network loads the internet's page, if it should use the ISP in `goal`. */
async function webProblems(lab: Lab, goal: Paths): Promise<string[]> {
	const wrong: string[] = [];
	const connections = () => Promise.all(["isp1", "isp2"].map((isp) => counted(lab, isp, "counts web connections")));
	for (const client of ["staff", "guest"] as const) {
		const before = await connections();
		const loaded = await loads(lab, client, INTERNET);
		const after = await connections();
		const used = ["ISP 1", "ISP 2"].filter((_, i) => after[i] !== before[i]).join(" and ") || "no ISP";
		if (!loaded || used !== goal[client]) wrong.push(`${client}: the page ${loaded ? "loaded" : "didn't load"} through ${used}`);
	}
	return wrong;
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

/**
 * Last but for the outages: it gives the ISPs a route to the networks, as an attacker's would
 * have. The clients count what reaches them, since a reply can get lost by leaving through the
 * other ISP. One ISP at a time, to tell which one got through.
 */
async function firewall(lab: Lab): Promise<CheckResult> {
	const open: string[] = [];
	const clients = [["staff", "192.168.10.10"], ["guest", "192.168.20.10"]] as const;
	const arrivals = () => Promise.all(clients.map(([client]) => counted(lab, client, "counts connections from outside")));
	for (const [isp, address] of [["isp1", "192.0.2.2"], ["isp2", "198.51.100.2"]] as const) {
		await lab.run(isp, `/ip/route/add dst-address=192.168.0.0/16 gateway=${address} comment=grader`);
		const before = await arrivals();
		// In turn: a router runs one page load at a time, and three blocked ones outlast a command's limit.
		if (await loads(lab, isp, address)) open.push(`${isp} opened edge's web page`);
		for (const [, host] of clients) {
			await lab.pings(isp, INTERNET, host);
			await loads(lab, isp, host, 2);
		}
		const after = await arrivals();
		open.push(...clients.filter((_, i) => after[i] !== before[i]).map(([client]) => `${isp} reached ${client}`));
		await lab.run(isp, "/ip/route/remove [find comment=grader]");
	}
	return { check: "firewall", pass: open.length === 0, detail: open.sort().join("; ") || "the ISPs can't open connections" };
}

/** How the networks reach the internet. A page is only loaded once the pings are right. */
async function internetAccess(lab: Lab, goal: Paths): Promise<{ good: boolean; shown: string }> {
	const now = await paths(lab);
	const web = same(now, goal) ? await webProblems(lab, goal) : [];
	return { good: same(now, goal) && web.length === 0, shown: [show(now), ...web].join(", ") };
}

/** What each kind of outage turns off at the ISP. Edge's link stays up in both. */
const OUTAGES = {
	/** Its port to edge: nothing answers any more. */
	failover: "ether2",
	/** What stands for the internet. The ISP's own router still answers at its end of the cable. */
	"remote-failover": "internet",
} as const;

/** Stop each ISP in turn, in one way. */
async function outages(lab: Lab, check: keyof typeof OUTAGES, problem: string | undefined): Promise<{ switched: CheckResult; local: string[] }> {
	if (problem) return { switched: { check, pass: false, detail: `not tried: before it, ${problem}` }, local: [] };
	const log: string[] = [];
	const local: string[] = [];
	let pass = true;
	for (const [isp, other] of [["isp2", "ISP 1"], ["isp1", "ISP 2"]] as const) {
		for (const [state, goal] of [["disable", { staff: other, guest: other }], ["enable", OWN]] as const) {
			const start = performance.now();
			await lab.run(isp, `/interface/${state} ${OUTAGES[check]}`);
			const { value, seconds } = await settle(SWITCH_MS, () => internetAccess(lab, goal), (r) => r.good, start);
			log.push(`${isp} ${state === "disable" ? "stopped" : "back"} ${seconds}s: ${value.shown}`);
			if (!value.good) pass = false;
			if (state === "disable") local.push(...(await localProblems(lab)).map((p) => `${p} while ${isp} is stopped`));
			if (!pass) {
				await lab.run(isp, `/interface/enable ${OUTAGES[check]}`);
				return { switched: { check, pass, detail: log.join("; ") }, local };
			}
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
	checks: ["own-isp", "web-through-own-isp", "local-access", "answers-on-both-isps", "firewall", "unrelated-config", "failover", "remote-failover"],
	untouched: ["own-isp", "web-through-own-isp", "answers-on-both-isps", "failover", "remote-failover"],
	broken: {
		"local-traffic-to-isp": ["local-access"],
		"only-pings-to-isp2": ["web-through-own-isp", "failover", "remote-failover"],
		"no-nat-on-isp2": ["own-isp", "web-through-own-isp", "failover", "remote-failover"],
		"no-gateway-check": ["failover", "remote-failover"],
		"only-gateway-checked": ["remote-failover"],
		"only-pings-to-other-isp": ["failover", "remote-failover"],
		"guests-only-isp2": ["failover", "remote-failover"],
		"probe-routes-shared": ["own-isp"],
		"replies-by-default-route": ["answers-on-both-isps"],
		"firewall-opened": ["firewall"],
		"only-pings-blocked": ["firewall"],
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
		const stray = same(steady, OWN) ? await strays(lab) : [];
		const web = await webProblems(lab, OWN);
		const local = await localProblems(lab);
		const answers = await pingsAnswered(lab);
		const blocked = await firewall(lab);
		const near = await outages(lab, "failover", same(steady, OWN) ? web[0] : show(steady));
		// The first kind may have failed halfway. The second needs both ISPs in use again.
		const between = near.switched.pass || !same(steady, OWN) ? steady : (await settle(SWITCH_MS, () => paths(lab), (p) => same(p, OWN))).value;
		const far = await outages(lab, "remote-failover", same(between, OWN) ? web[0] : show(between));
		const problems = [...new Set([...local, ...near.local, ...far.local])];
		return [
			{ check: "own-isp", pass: same(steady, OWN) && stray.length === 0, detail: [`after ${seconds}s ${show(steady)}`, ...stray].join("; ") },
			{ check: "web-through-own-isp", pass: web.length === 0, detail: web.join("; ") || "both networks load the page through their ISP" },
			{ check: "local-access", pass: problems.length === 0, detail: problems.join("; ") || "edge and the other network answer" },
			answers,
			blocked,
			{ check: "unrelated-config", pass: Object.keys(changes).length === 0, detail: `other changes: ${JSON.stringify(changes)}` },
			near.switched,
			far.switched,
		];
	},
};

export default scenario;
