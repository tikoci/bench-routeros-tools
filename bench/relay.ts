/**
 * The agent's only way to its model: passes its requests on and adds the maintainer's
 * sign-in on the way. The agent never holds the sign-in, so it can't leak it, and it can
 * use it for nothing but the model.
 */

/** A share of the subscription's allowance. */
export interface Limit {
	window: "5 hours" | "week";
	/** 0 to 1. */
	used: number;
	/** ISO 8601. */
	resetsAt: string;
}

export interface Upstream {
	origin: string;
	/** The one path that agents may use. */
	path: string;
	/** Tool types that run in the sandbox. Any other could run at the provider, with web access. */
	localTools: RegExp;
	/** Headers with the sign-in, read anew for each request because it changes when it is renewed. */
	signIn(): Promise<Record<string, string>>;
	/** The allowance used so far, as the headers of a response tell it. */
	limits(headers: Headers): Limit[];
}

/** A tool in a request that the provider would run, or undefined. */
export function remoteTool(body: unknown, localTools: RegExp): string | undefined {
	const { tools, mcp_servers: servers } = body as { tools?: unknown; mcp_servers?: unknown };
	if (Array.isArray(servers) && servers.length > 0) return "mcp_servers";
	for (const tool of Array.isArray(tools) ? tools : []) {
		const { type, tools: nested } = tool as { type?: unknown; tools?: unknown };
		if (type !== undefined && !localTools.test(String(type))) return String(type);
		const inner = remoteTool({ tools: nested }, localTools);
		if (inner !== undefined) return inner;
	}
	return undefined;
}

export class Relay {
	readonly #upstream: Upstream;
	/** Requests that the model answered. */
	answered = 0;
	/** Why the API failed the latest request, if it did. A request that was itself at fault, such as one that is too long, doesn't count. */
	failure: string | undefined;
	/** The models asked for. */
	readonly models = new Set<string>();
	limits: Limit[] = [];

	constructor(upstream: Upstream) {
		this.#upstream = upstream;
	}

	readonly fetch = async (request: Request): Promise<Response> => {
		const { origin, path, localTools, signIn, limits } = this.#upstream;
		const url = new URL(request.url);
		if (request.method !== "POST" || url.pathname !== path) return new Response("not relayed\n", { status: 403 });
		const text = await request.text();
		let body: { model?: unknown };
		try {
			body = JSON.parse(text) as { model?: unknown };
		} catch {
			return new Response("not JSON\n", { status: 400 });
		}
		const remote = remoteTool(body, localTools);
		if (remote !== undefined) return new Response(`${remote} isn't allowed here\n`, { status: 403 });

		const headers = new Headers(request.headers);
		for (const name of ["host", "content-length", "connection", "x-api-key"]) headers.delete(name);
		headers.set("accept-encoding", "identity");
		try {
			for (const [name, value] of Object.entries(await signIn())) headers.set(name, value);
			const response = await fetch(origin + path + url.search, { method: "POST", headers, body: text, redirect: "manual", signal: request.signal });
			if (typeof body.model === "string") this.models.add(body.model);
			const read = limits(response.headers);
			if (read.length > 0) this.limits = read;
			if (response.ok) this.answered++;
			this.failure = [401, 403, 408, 429].includes(response.status) || response.status >= 500 ? `the model's API answered ${response.status}` : undefined;
			const answer = new Headers(response.headers);
			for (const name of ["content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie"]) answer.delete(name);
			return new Response(response.body, { status: response.status, headers: answer });
		} catch (error) {
			this.failure = `the model's API can't be reached: ${error instanceof Error ? error.message : String(error)}`;
			return new Response("the model's API can't be reached\n", { status: 502 });
		}
	};
}
