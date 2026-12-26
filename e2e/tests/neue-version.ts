import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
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
      this.answer(request, response).catch(() => {
        response.statusCode = 502;
        response.end();
      });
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

  private async answer(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    let path = request.url ?? "/";
    if (this.released && path.startsWith("/assets/")) {
      if (path.startsWith(`/assets/${PREFIX}`)) {
        path = path.replace(PREFIX, "");
      } else if (new RegExp(HASHED.source).test(path)) {
        response.statusCode = 404;
        response.end("weg");
        return;
      }
    }
    const answer = await this.forward(request, path);
    let data = await body(answer);
    if (
      this.released &&
      /javascript|html/.test(answer.headers["content-type"] ?? "")
    ) {
      data = this.renew(data, path);
    }
    const headers = { ...answer.headers };
    delete headers["transfer-encoding"];
    response.writeHead(answer.statusCode ?? 502, {
      ...headers,
      "content-length": data.length,
    });
    response.end(data);
  }

  /** Weiterreichen, immer an die Testumgebung: Die Anfrage bestimmt nur den Pfad. */
  private async forward(
    request: IncomingMessage,
    path: string,
  ): Promise<IncomingMessage> {
    const target = new URL(BASE_URL);
    const headers = { ...request.headers, host: target.host };
    // Unverpackt und immer vollständig, damit sich der Inhalt ersetzen lässt
    delete headers["accept-encoding"];
    delete headers["if-none-match"];
    delete headers["if-modified-since"];
    if (headers.origin) {
      headers.origin = target.origin;
    }
    const data = await body(request);
    return new Promise((resolve, reject) => {
      httpRequest(
        {
          hostname: target.hostname,
          port: target.port,
          path,
          method: request.method,
          headers,
        },
        resolve,
      )
        .on("error", reject)
        .end(data);
    });
  }

  private renew(data: Buffer, path: string): Buffer {
    const text = data
      .toString("utf-8")
      .replace(HASHED, `${PREFIX}$1`)
      .replaceAll(this.version, NEXT_VERSION);
    return Buffer.from(path === "/sw.js" ? `${text}\n// neu` : text);
  }
}
