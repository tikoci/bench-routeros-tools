/**
 * Runs inside the sandbox, which has a network of its own with nothing on it. Listens
 * where the agent expects its routers and its model, hands each connection to the Unix
 * socket that sandbox.ts serves outside, then runs the agent.
 *
 * Mounted into the sandbox as one file, so it imports nothing from this repo.
 */
import { connect, createServer } from "node:net";

export interface Listener {
	host: string;
	port: number;
	/** The Unix socket that leads out. */
	socket: string;
}

const { listeners, command } = JSON.parse(process.argv[2] ?? "") as { listeners: Listener[]; command: string[] };

await Promise.all(listeners.map(({ host, port, socket }) => new Promise<void>((ready, fail) => {
	const server = createServer((inner) => {
		const outer = connect(socket);
		inner.pipe(outer).pipe(inner);
		inner.on("error", () => outer.destroy());
		outer.on("error", () => inner.destroy());
	});
	server.once("error", fail);
	server.listen(port, host, ready);
})));

const agent = Bun.spawn(command, { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
process.exit(await agent.exited);
