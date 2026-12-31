import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { parseFrame } from "@praxis/client";
import type { Logger } from "@praxis/core/types";
import { serializeErrorRedacted } from "@praxis/core/types";
import { type WebSocket, WebSocketServer } from "ws";
import type { Attachment, RemoteSessions } from "./remote-sessions.js";
import { saveUpload } from "./uploads.js";

const HEARTBEAT_MS = 30_000;
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

export interface RemoteServer {
  port: number;
  close: () => Promise<void>;
}

/** Remote access is off unless `PRAXIS_REMOTE_PORT` names a valid port. */
export function readRemotePort(env: NodeJS.ProcessEnv): number | null {
  const port = Number(env.PRAXIS_REMOTE_PORT);
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
}

/**
 * Praxis has no login, so the network path is the access control: the server
 * listens on loopback, and the only outside route is `tailscale serve`, which
 * stamps requests from the owner's tailnet with an identity header.
 *
 * The Host allowlist defeats DNS rebinding, the Origin check stops other
 * websites open on the host from connecting, and Funnel (public internet)
 * traffic is refused even if someone turns it on.
 */
export function isTrustedRequest(headers: IncomingHttpHeaders): boolean {
  const host = headers.host ?? "";
  const hostname = host.replace(/:\d+$/, "");
  const viaTailnet = hostname.endsWith(".ts.net");
  if (!viaTailnet && hostname !== "localhost" && hostname !== "127.0.0.1") return false;
  if (headers["tailscale-funnel-request"] !== undefined) return false;
  if (viaTailnet && !headers["tailscale-user-login"]) return false;
  if (headers.origin === undefined) return true;
  return URL.canParse(headers.origin) && new URL(headers.origin).host === host;
}

export async function startRemoteServer(opts: {
  port: number;
  rendererDir: string;
  sessions: RemoteSessions;
  log: Logger;
}): Promise<RemoteServer> {
  const { rendererDir, sessions } = opts;
  const log = opts.log.child({ component: "remote" });

  const server = createServer((req, res) => {
    void handleRequest(req, res, rendererDir).catch((err: unknown) => {
      log.error("remote.request_failed", { err: serializeErrorRedacted(err) });
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const clientId = url.searchParams.get("client");
    // Browsers always send Origin on WebSocket upgrades; its absence is suspect.
    const trusted = isTrustedRequest(req.headers) && req.headers.origin !== undefined;
    if (!trusted || url.pathname !== "/ws" || !clientId) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => serveSocket(ws, clientId, sessions, log));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : opts.port;
  log.info("remote.listening", { port });

  return {
    port,
    close: async () => {
      sessions.shutdown();
      for (const ws of sockets.clients) ws.terminate();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function serveSocket(ws: WebSocket, clientId: string, sessions: RemoteSessions, log: Logger): void {
  let attachment: Attachment | null = null;
  let alive = true;
  const heartbeat = setInterval(() => {
    if (!alive) {
      ws.terminate();
      return;
    }
    alive = false;
    ws.ping();
  }, HEARTBEAT_MS);

  ws.on("pong", () => {
    alive = true;
  });
  ws.on("message", (data) => {
    try {
      const frame = parseFrame(data.toString());
      if (frame.k !== "hello") {
        attachment?.receive(frame);
        return;
      }
      attachment = sessions.attach(clientId, frame.a, (text) => {
        if (ws.readyState === ws.OPEN) ws.send(text);
      });
    } catch (err) {
      log.warn("remote.bad_frame", { err: serializeErrorRedacted(err) });
      ws.close(1003);
    }
  });
  ws.on("error", (err) => log.debug("remote.socket_error", { err: serializeErrorRedacted(err) }));
  ws.on("close", () => {
    clearInterval(heartbeat);
    attachment?.detach();
  });
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  rendererDir: string,
): Promise<void> {
  if (!isTrustedRequest(req.headers)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  if (req.method === "POST" && pathname === "/upload") {
    await handleUpload(req, res);
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }
  await serveAsset(res, rendererDir, pathname);
}

async function handleUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // A custom header forces a CORS preflight, which cross-site pages fail.
  const filename = req.headers["x-praxis-filename"];
  if (typeof filename !== "string" || req.headers.origin === undefined) {
    res.writeHead(400).end();
    return;
  }
  try {
    const filePath = await saveUpload(req, decodeURIComponent(filename));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ filePath }));
  } catch (err) {
    res.writeHead(413).end(err instanceof Error ? err.message : "Upload failed");
  }
}

async function serveAsset(
  res: ServerResponse,
  rendererDir: string,
  pathname: string,
): Promise<void> {
  const extension = path.extname(pathname);
  const contentType = CONTENT_TYPES[extension];
  const isPage = contentType === undefined || extension === ".html";
  const file = isPage ? "index.html" : decodeURIComponent(pathname);
  const resolved = path.resolve(rendererDir, `.${path.sep}${file}`);
  if (!resolved.startsWith(path.resolve(rendererDir) + path.sep)) {
    res.writeHead(404).end();
    return;
  }
  let body: Buffer | string;
  try {
    body = await readFile(resolved);
  } catch {
    res.writeHead(404).end();
    return;
  }
  // Asset URLs are relative for file://; nested routes need them rooted.
  if (isPage) body = body.toString("utf8").replace("<head>", '<head><base href="/" />');
  res.writeHead(200, {
    "Content-Type": isPage ? "text/html; charset=utf-8" : contentType,
    "Cache-Control": pathname.startsWith("/assets/")
      ? "public, max-age=31536000, immutable"
      : "no-cache",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
  });
  res.end(body);
}
