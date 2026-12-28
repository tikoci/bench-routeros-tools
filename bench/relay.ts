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

/**
 * Whether a request has the provider fetch something from the web: an image or a document
 * may be given as an address, and this repo's solutions are at one.
 */
export function remoteContent(value: unknown): boolean {
	if (Array.isArray(value)) return value.some(remoteContent);
	if (typeof value !== "object" || value === null) return false;
	const { type, source, image_url: image, file_url: file } = value as Record<string, unknown>;
	if ((type === "image" || type === "document") && (source as { type?: unknown } | undefined)?.type === "url") return true;
	if (type === "input_image" && image !== undefined && !(typeof image === "string" && image.startsWith("data:"))) return true;
	if (type === "input_file" && file !== undefined) return true;
	// What a model passes to a tool is only text to the provider.
	return Object.entries(value).some(([key, inner]) => !(type === "tool_use" && key === "input") && remoteContent(inner));
}

/** Pass a body on as it arrives, and tell when it breaks off at its source. */
function watched(body: ReadableStream<Uint8Array>, onBroken: (error: unknown) => void): ReadableStream<Uint8Array> {
	const reader = body.getReader();
	return new ReadableStream({
		async pull(controller) {
			try {
				const { done, value } = await reader.read();
				if (done) controller.close();
				else controller.enqueue(value);
			} catch (error) {
				onBroken(error);
				controller.error(error);
			}
		},
		cancel: (reason) => reader.cancel(reason),
	});
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class Relay {
	readonly #upstream: Upstream;
	/** Requests that the model answered. */
	answered = 0;
	/** Why the API failed the latest request, if it did. A request that was itself at fault, such as one that is too long, doesn't count. */
	failure: string | undefined;
	/** The models asked for. */
	readonly models = new Set<string>();
	/** The latest reading of each window. A response may leave one out. */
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
		if (remoteContent(body)) return new Response("content from the web isn't allowed here\n", { status: 403 });

		const headers = new Headers(request.headers);
		for (const name of ["host", "content-length", "connection", "x-api-key"]) headers.delete(name);
		headers.set("accept-encoding", "identity");
		// An agent that hangs up, or is stopped, isn't a failure of the API.
		const fail = (reason: string) => {
			if (!request.signal.aborted) this.failure = reason;
		};
		try {
			for (const [name, value] of Object.entries(await signIn())) headers.set(name, value);
			const response = await fetch(origin + path + url.search, { method: "POST", headers, body: text, redirect: "manual", signal: request.signal });
			if (typeof body.model === "string") this.models.add(body.model);
			const read = limits(response.headers);
			this.limits = [...this.limits.filter((l) => !read.some((r) => r.window === l.window)), ...read];
			if (response.ok) this.answered++;
			this.failure = [401, 403, 408, 429].includes(response.status) || response.status >= 500 ? `the model's API answered ${response.status}` : undefined;
			const answer = new Headers(response.headers);
			for (const name of ["content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie"]) answer.delete(name);
			const passedOn = response.body && watched(response.body, (error) => fail(`the model's answer broke off: ${message(error)}`));
			return new Response(passedOn, { status: response.status, headers: answer });
		} catch (error) {
			fail(`the model's API can't be reached: ${message(error)}`);
			return new Response("the model's API can't be reached\n", { status: 502 });
		}
	};
}
