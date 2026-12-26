/** Reading what RouterOS prints. Pure functions; no device access. */

/** The commands in a .rsc file: one per line, without comments and blank lines. */
export function commands(rsc: string): string[] {
	return rsc.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
}

/**
 * Replies received, from the output of `:put [/ping …]`.
 *
 * RouterOS prints the whole ping table first and the returned count on the last line.
 */
export function pingReplies(output: string): number {
	const last = output.trim().split(/\r?\n/).at(-1)?.trim() ?? "";
	if (!/^\d+$/.test(last)) throw new Error(`no reply count at the end of the ping output: ${JSON.stringify(output.slice(-200))}`);
	return Number(last);
}

/**
 * A default record that RouterOS 7.24 and 7.25 put in some exports and leave out of others,
 * with nothing changed in between. One that has been edited doesn't match.
 */
const UNTOUCHED_DEFAULT = "/system keymat-provider add disabled=yes key-size=0 name=default qkd-cache-size=0 qkd-certificate=*0 type=qkd";

/** The settings in an `/export terse`, without its header comments. Throws if it is incomplete. */
export function exportLines(output: string): string[] {
	if (!/^# .* by RouterOS /m.test(output)) throw new Error(`not an export: ${JSON.stringify(output.slice(0, 200))}`);
	// RouterOS skips a menu that doesn't answer, and says so only in a comment.
	const skipped = /^\s*#\s*error.*$/im.exec(output);
	if (skipped) throw new Error(`the export is incomplete: ${skipped[0].trim()}`);
	return commands(output).filter((line) => line !== UNTOUCHED_DEFAULT);
}

/** Fields that change without anyone configuring anything. */
const VOLATILE = new Set([".id", "last-logged-in", "expired", "expires-after"]);

/** A menu that `/export` leaves out, read over REST, as one line per entry. */
export function unexportedLines(menu: string, entries: unknown): string[] {
	if (!Array.isArray(entries)) throw new Error(`${menu} didn't return a list: ${JSON.stringify(entries).slice(0, 200)}`);
	return entries.map((entry: Record<string, unknown>) =>
		[menu, ...Object.keys(entry).filter((k) => !VOLATILE.has(k)).sort().map((k) => `${k}=${entry[k]}`)].join(" "));
}

export interface ExportChange {
	added: string[];
	removed: string[];
	/** Lines in both, but in another order in a menu where order matters. */
	moved: string[];
}

/** Menus that RouterOS evaluates from the top down. Elsewhere, order means nothing. */
const ORDERED = /^\/(ip firewall (filter|nat|mangle|raw)|ipv6 firewall (filter|nat|mangle|raw)|interface bridge (filter|nat)|ip ipsec policy|queue simple|routing rule) /;

/** What differs between two exports, leaving out what the task is allowed to change. */
export function exportChange(before: readonly string[], after: readonly string[], allowed: RegExp): ExportChange {
	const compare = (from: readonly string[], other: readonly string[]) => {
		const left = [...other];
		const extra: string[] = [];
		const ordered: string[] = [];
		for (const line of from) {
			if (allowed.test(line)) continue;
			const i = left.indexOf(line);
			if (i < 0) {
				extra.push(line);
				continue;
			}
			left.splice(i, 1);
			if (ORDERED.test(line)) ordered.push(line);
		}
		return { extra, ordered };
	};
	const was = compare(before, after);
	const is = compare(after, before);
	return { added: is.extra, removed: was.extra, moved: is.ordered.filter((line, i) => line !== was.ordered[i]) };
}

export type Route = Record<string, string | undefined>;

const ipv4 = (address: string): number => address.split(".").reduce((n, octet) => n * 256 + Number(octet), 0);

/** The active IPv4 routes that carry traffic to `address`: those with the longest matching prefix. */
export function routesTo(routes: readonly Route[], address: string): Route[] {
	const matching = routes.flatMap((route) => {
		const match = /^(\d+\.\d+\.\d+\.\d+)(?:\/(\d+))?$/.exec(route["dst-address"] ?? "");
		if (!match?.[1] || route.active !== "true" || (route["routing-table"] ?? "main") !== "main") return [];
		const length = Number(match[2] ?? 32);
		const block = 2 ** (32 - length);
		return Math.floor(ipv4(address) / block) === Math.floor(ipv4(match[1]) / block) ? [{ route, length }] : [];
	});
	const longest = Math.max(...matching.map((m) => m.length));
	return matching.filter((m) => m.length === longest).map((m) => m.route);
}
