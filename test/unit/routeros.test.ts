import { describe, expect, test } from "bun:test";
import { commands, exportChange, exportLines, pingReplies, routesTo, unexportedLines } from "../../bench/routeros.ts";

describe("pingReplies", () => {
	// Captured from RouterOS 7.25.3: the table comes before the count.
	const table = "  SEQ HOST                                     SIZE TTL TIME       STATUS      \r\n"
		+ "    0 10.255.0.3                                 56  63 868us     \r\n"
		+ "    sent=1 received=1 packet-loss=0% min-rtt=868us avg-rtt=868us \r\n   max-rtt=868us \r\n\r\n";

	test("reads the count after the table", () => {
		expect(pingReplies(`${table}1`)).toBe(1);
		expect(pingReplies(`${table}0\r\n`)).toBe(0);
	});

	test("refuses output without a count instead of calling it no reply", () => {
		expect(() => pingReplies(table)).toThrow("no reply count");
		expect(() => pingReplies("failure: invalid value")).toThrow("no reply count");
		expect(() => pingReplies("")).toThrow("no reply count");
	});
});

test("commands drops comments and blank lines", () => {
	expect(commands("# why\n\n/ip/route/add gateway=1.1.1.1\r\n")).toEqual(["/ip/route/add gateway=1.1.1.1"]);
});

describe("exportChange", () => {
	const before = exportLines("# 2026-12-25 12:00:00 by RouterOS 7.25.3\r\n/ip address add address=10.0.0.1/24\r\n/ip firewall filter add chain=input\r\n");
	const ospf = /^\/routing ospf /;

	test("ignores the header and what the task allows", () => {
		const after = exportLines(`# 2026-12-25 12:05:00 by RouterOS 7.25.3\r\n${before.join("\r\n")}\r\n/routing ospf instance add name=x\r\n`);
		expect(exportChange(before, after, ospf)).toEqual({ added: [], removed: [], moved: [] });
	});

	test("reports lines added and removed", () => {
		expect(exportChange(before, ["/ip address add address=10.0.0.1/24", "/ip route add gateway=1.1.1.1"], ospf)).toEqual({
			added: ["/ip route add gateway=1.1.1.1"],
			removed: ["/ip firewall filter add chain=input"],
			moved: [],
		});
	});

	test("counts repeated lines", () => {
		expect(exportChange(["a", "a"], ["a"], ospf)).toEqual({ added: [], removed: ["a"], moved: [] });
	});

	test("reports a new order only where order matters", () => {
		const [accept, drop] = ["/ip firewall filter add action=accept", "/ip firewall filter add action=drop"];
		expect(exportChange([accept, drop], [drop, accept], ospf)).toEqual({ added: [], removed: [], moved: [drop, accept] });
		expect(exportChange([accept, drop], ["/ip firewall filter add action=log", accept, drop], ospf).moved).toEqual([]);
		expect(exportChange(["/ip address add a", "/ip address add b"], ["/ip address add b", "/ip address add a"], ospf).moved).toEqual([]);
	});
});

test("exportLines refuses an incomplete export", () => {
	const header = "# 2026-12-25 12:00:00 by RouterOS 7.25.3\r\n";
	expect(() => exportLines(`${header}/ip address add a\r\n#error exporting "/ip/firewall" (timeout)\r\n`)).toThrow("incomplete: #error exporting");
	expect(() => exportLines("")).toThrow("not an export");
	expect(exportLines(`${header}/ip address add comment="# error" address=10.0.0.1\r\n`)).toHaveLength(1);
});

test("unexportedLines shows a changed user, and not a login", () => {
	const user = { ".id": "*1", name: "admin", group: "full", "last-logged-in": "2026-12-25 12:00:00" };
	const line = unexportedLines("/user", [user]);
	expect(line).toEqual(["/user group=full name=admin"]);
	expect(unexportedLines("/user", [{ ...user, "last-logged-in": "2026-12-25 13:00:00" }])).toEqual(line);
	expect(unexportedLines("/user", [{ ...user, comment: "x" }])).not.toEqual(line);
	expect(() => unexportedLines("/user", { error: 400 })).toThrow("didn't return a list");
});

test("routesTo finds the routes that carry the traffic", () => {
	const route = (dst: string, more = {}) => ({ "dst-address": dst, active: "true", "routing-table": "main", ...more });
	const [byDefault, summary, host] = [route("0.0.0.0/0"), route("10.255.0.0/31"), route("10.255.0.3/32")];
	const table = [byDefault, summary, host, route("fe80::/64"), { active: "true" }];
	expect(routesTo(table, "10.255.0.1")).toEqual([summary]);
	expect(routesTo(table, "10.255.0.3")).toEqual([host]);
	expect(routesTo(table, "10.255.0.2")).toEqual([byDefault]);
	expect(routesTo([host, host], "10.255.0.3")).toHaveLength(2);
	expect(routesTo([route("10.255.0.3/32", { active: undefined }), route("10.255.0.3", { "routing-table": "x" })], "10.255.0.3")).toEqual([]);
});

test("exportLines leaves out the default keymat-provider, unless it was edited", () => {
	const header = "# 2026-12-26 12:00:00 by RouterOS 7.25.3\r\n";
	// Captured from RouterOS 7.25.3 and 7.24.8.
	const line = "/system keymat-provider add disabled=yes key-size=0 name=default qkd-cache-size=0 qkd-certificate=*0 type=qkd";
	expect(exportLines(`${header}${line}\r\n`)).toEqual([]);
	expect(exportLines(`${header}${line.replace("disabled=yes", "disabled=no")}\r\n`)).toHaveLength(1);
});
