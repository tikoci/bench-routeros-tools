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

/** The settings in an `/export terse`, without its header comments. */
export function exportLines(output: string): string[] {
	return commands(output);
}

export interface ExportChange {
	added: string[];
	removed: string[];
}

/** Lines added and removed between two exports, leaving out what the task is allowed to change. */
export function exportChange(before: readonly string[], after: readonly string[], allowed: RegExp): ExportChange {
	const extra = (from: readonly string[], other: readonly string[]) => {
		const left = [...other];
		return from.filter((line) => {
			const i = left.indexOf(line);
			if (i >= 0) left.splice(i, 1);
			return i < 0 && !allowed.test(line);
		});
	};
	return { added: extra(after, before), removed: extra(before, after) };
}
