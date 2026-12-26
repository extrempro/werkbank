import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { BASE_URL } from "./helpers";

/** Dateien des Frontend-Builds mit Kennung im Namen, z. B. „index-Ab12Cd34.js“ */
const HASHED = /(?<![\w.-])([\w.]+(?:-[\w.]+)*-[\w-]{8}\.(?:js|mjs|css))/g;
const PREFIX = "neu.";
/** Version, die nach dem Ausrollen läuft */
export const NEXT_VERSION = "999.0.0";

async function body(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/**
 * Steht vor der Werkbank und rollt auf Zuruf eine „neue Version“ aus, wie es der Server täte:
 * anderer Service Worker, andere Dateinamen, die alten Dateien gibt es nicht mehr. Die
 * Testumgebung selbst hat nur einen Build. Gleicher Rechnername, damit die Anmeldung gilt.
 */
export class ReleaseServer {
  private released = false;
  private server: Server | null = null;
  url = "";

  /** `version`: die laufende Version, sie wird nach dem Ausrollen ersetzt. */
  constructor(private readonly version: string) {}

  async start(): Promise<void> {
    this.server = createServer((request, response) => {
      this.forward(request).then(
        async (answer) => {
          answer.headers.forEach((value, name) => {
            // fetch hat den Inhalt schon entpackt
            if (
              !/^(content-(encoding|length)|transfer-encoding|connection|set-cookie)$/.test(
                name,
              )
            ) {
              response.setHeader(name, value);
            }
          });
          const cookies = answer.headers.getSetCookie();
          if (cookies.length > 0) {
            response.setHeader("set-cookie", cookies);
          }
          response.statusCode = answer.status;
          response.end(await this.content(answer));
        },
        () => {
          response.statusCode = 502;
          response.end();
        },
      );
    });
    const { hostname } = new URL(BASE_URL);
    await new Promise<void>((resolve) =>
      this.server!.listen(0, hostname, resolve),
    );
    this.url = `http://${hostname}:${(this.server.address() as AddressInfo).port}`;
  }

  release(): void {
    this.released = true;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }

  private async forward(request: IncomingMessage): Promise<Response> {
    let path = request.url ?? "/";
    if (this.released && path.startsWith("/assets/")) {
      if (path.startsWith(`/assets/${PREFIX}`)) {
        path = path.replace(PREFIX, "");
      } else if (new RegExp(HASHED.source).test(path)) {
        return new Response("weg", { status: 404 });
      }
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (
        typeof value === "string" &&
        !/^(host|connection|content-length|accept-encoding|if-none-match|if-modified-since)$/.test(
          name,
        )
      ) {
        headers.set(name, value);
      }
    }
    if (headers.has("origin")) {
      headers.set("origin", new URL(BASE_URL).origin);
    }
    const method = request.method ?? "GET";
    const data = await body(request);
    return fetch(new URL(path, BASE_URL), {
      method,
      headers,
      body: data.length > 0 ? new Uint8Array(data) : undefined,
      redirect: "manual",
    });
  }

  private async content(answer: Response): Promise<Buffer> {
    const data = Buffer.from(await answer.arrayBuffer());
    const type = answer.headers.get("content-type") ?? "";
    if (!this.released || !/javascript|html/.test(type)) {
      return data;
    }
    const text = data
      .toString("utf-8")
      .replace(HASHED, `${PREFIX}$1`)
      .replaceAll(this.version, NEXT_VERSION);
    return Buffer.from(
      new URL(answer.url).pathname === "/sw.js" ? `${text}\n// neu` : text,
    );
  }
}
