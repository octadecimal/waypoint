import { createServer } from "node:http";

/** Another program that took a port. It records everything it is sent, word for word. */
export interface Stranger {
  readonly address: string;
  readonly received: string[];
  close: () => Promise<void>;
}

/** Starts a program on a port of this machine that gives every request the same answer. */
export async function startStranger(port: number, answer: { type: string; body: string }): Promise<Stranger> {
  const received: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (part: Buffer) => { body += part.toString(); }).on("end", () => {
      received.push(`${request.method ?? ""} ${request.url ?? ""}\n${request.rawHeaders.join("\n")}\n\n${body}`);
      response.writeHead(200, { "content-type": answer.type }).end(answer.body);
    });
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject).listen(port, "127.0.0.1", resolve); });
  const listening = server.address();
  if (typeof listening !== "object" || listening === null) throw new Error("The program does not listen.");
  return {
    address: `http://127.0.0.1:${String(listening.port)}`,
    received,
    close: () => new Promise((resolve) => {
      server.close(() => { resolve(); });
      server.closeAllConnections();
    }),
  };
}
