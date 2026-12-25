import { describe, expect, test } from "bun:test";
import { commands, exportChange, exportLines, pingReplies } from "../../bench/routeros.ts";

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
		expect(exportChange(before, after, ospf)).toEqual({ added: [], removed: [] });
	});

	test("reports lines added and removed", () => {
		expect(exportChange(before, ["/ip address add address=10.0.0.1/24", "/ip route add gateway=1.1.1.1"], ospf)).toEqual({
			added: ["/ip route add gateway=1.1.1.1"],
			removed: ["/ip firewall filter add chain=input"],
		});
	});

	test("counts repeated lines", () => {
		expect(exportChange(["a", "a"], ["a"], ospf)).toEqual({ added: [], removed: ["a"] });
	});
});
