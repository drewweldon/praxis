import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createIpcTransport, createWebSocketBridge } from "@praxis/client";
import type { Logger } from "@praxis/core/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import type { ChannelFn } from "../channel-registry.js";
import { isTrustedRequest, type RemoteServer, startRemoteServer } from "../remote/remote-server.js";
import { RemoteSessions } from "../remote/remote-sessions.js";

const log = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => log,
} as unknown as Logger;

describe("isTrustedRequest", () => {
  const phone = { host: "pc.tail1.ts.net", "tailscale-user-login": "me@example.com" };

  it.each([
    ["this computer", { host: "localhost:4747", origin: "http://localhost:4747" }],
    ["the owner's tailnet", { ...phone, origin: "https://pc.tail1.ts.net" }],
  ])("accepts %s", (_name, headers) => {
    expect(isTrustedRequest(headers)).toBe(true);
  });

  it.each([
    [
      "another website open on this computer",
      { host: "localhost:4747", origin: "https://evil.test" },
    ],
    ["a sandboxed page", { host: "localhost:4747", origin: "null" }],
    ["a DNS-rebound host", { host: "evil.test:4747", origin: "http://evil.test:4747" }],
    ["a direct LAN address", { host: "192.168.1.5:4747" }],
    ["public Funnel traffic", { ...phone, "tailscale-funnel-request": "?1" }],
    ["a tailnet host without an identity", { host: "pc.tail1.ts.net" }],
  ])("rejects %s", (_name, headers) => {
    expect(isTrustedRequest(headers)).toBe(false);
  });
});

describe("remote server", () => {
  const handlers = new Map<string, ChannelFn>();
  const listeners = new Map<string, ChannelFn>();
  const windowSend = vi.fn();
  let sessions: RemoteSessions;
  let server: RemoteServer;
  let rendererDir: string;
  let origin: string;
  let sockets: WebSocket[];

  beforeEach(async () => {
    handlers.clear();
    listeners.clear();
    windowSend.mockClear();
    sockets = [];
    rendererDir = mkdtempSync(join(tmpdir(), "praxis-remote-test-"));
    writeFileSync(join(rendererDir, "index.html"), "<html><head></head></html>");
    sessions = new RemoteSessions(
      { handlers, listeners },
      () => ({ isDestroyed: () => false, send: windowSend }) as unknown as Electron.WebContents,
      log,
    );
    server = await startRemoteServer({ port: 0, rendererDir, sessions, log });
    origin = `http://localhost:${server.port}`;
    vi.stubGlobal(
      "WebSocket",
      class extends WebSocket {
        constructor(url: string) {
          super(url, { origin });
          this.on("error", () => {}); // bridges outlive the server and keep retrying
          sockets.push(this);
        }
      },
    );
  });

  afterEach(async () => {
    await server.close();
    rmSync(rendererDir, { recursive: true, force: true });
  });

  const bridge = () => createWebSocketBridge(`ws://localhost:${server.port}/ws`);

  it("runs registered handlers and returns rich values", async () => {
    handlers.set("praxis.x.get", (_event, n) => ({ n, at: new Date(5) }));
    await expect(bridge().invoke("praxis.x.get", 7)).resolves.toEqual({ n: 7, at: new Date(5) });
  });

  it("rejects unknown and host-only channels", async () => {
    handlers.set("praxis.ingest.pickFile", () => "C:\\secret");
    const client = bridge();
    await expect(client.invoke("praxis.nope")).rejects.toThrow("Not available");
    await expect(client.invoke("praxis.ingest.pickFile")).rejects.toThrow("Not available");
  });

  it("sends stream events to the client that started the stream, not the window", async () => {
    handlers.set("praxis.s.start", async (_event, streamId) => {
      const wc = sessions.webContentsGetter();
      wc.send(`praxis.s.events.${streamId}`, { kind: "event", payload: 1 });
      wc.send(`praxis.s.events.${streamId}`, { kind: "done" });
    });
    const seen: unknown[] = [];
    for await (const event of createIpcTransport(bridge()).stream("praxis.s")) seen.push(event);
    expect(seen).toEqual([1]);
    expect(windowSend).not.toHaveBeenCalled();

    sessions.webContentsGetter().send("praxis.s.events.desktop", "local");
    expect(windowSend).toHaveBeenCalledWith("praxis.s.events.desktop", "local");
  });

  it("finishes a stream across a dropped connection without losing events", async () => {
    let release = (): void => {};
    const dropped = new Promise<void>((resolve) => {
      release = resolve;
    });
    handlers.set("praxis.session.send.start", async (_event, streamId) => {
      const wc = sessions.webContentsGetter();
      const push = (n: number) =>
        wc.send(`praxis.session.send.events.${streamId}`, { kind: "event", payload: n });
      push(1);
      await dropped;
      push(2);
      push(3);
      wc.send(`praxis.session.send.events.${streamId}`, { kind: "done" });
    });
    // Bridges from earlier tests may still be retrying their own ports.
    const opened = () => sockets.filter((ws) => ws.url.includes(`:${server.port}/`));
    const seen: unknown[] = [];
    for await (const event of createIpcTransport(bridge()).stream("praxis.session.send")) {
      seen.push(event);
      if (event === 1) {
        const [first] = opened();
        first?.on("close", release);
        first?.terminate();
      }
    }
    expect(seen).toEqual([1, 2, 3]);
    expect(opened()).toHaveLength(2);
  });

  it("refuses sockets opened by other websites", async () => {
    const ws = new WebSocket(`ws://localhost:${server.port}/ws?client=a`, {
      origin: "https://evil.test",
    });
    await expect(
      new Promise((resolve, reject) => {
        ws.on("open", resolve);
        ws.on("error", reject);
      }),
    ).rejects.toThrow("403");
  });

  it("accepts uploads, ingests them, and deletes them afterwards", async () => {
    const response = await fetch(`${origin}/upload`, {
      method: "POST",
      headers: { Origin: origin, "X-Praxis-Filename": encodeURIComponent("../../né.txt") },
      body: "hello",
    });
    const { filePath } = (await response.json()) as { filePath: string };
    expect(filePath.startsWith(tmpdir())).toBe(true);
    let content = "";
    handlers.set("praxis.ingest.start", (_event, _streamId, req) => {
      content = readFileSync((req as { filePath: string }).filePath, "utf8");
    });
    await bridge().invoke("praxis.ingest.start", "s1", { filePath });
    expect(content).toBe("hello");
    expect(existsSync(filePath)).toBe(false);
  });

  it("will not ingest a file that already lives on this computer", async () => {
    const ingest = vi.fn();
    handlers.set("praxis.ingest.start", ingest);
    const filePath = join(rendererDir, "index.html");
    await expect(bridge().invoke("praxis.ingest.start", "s1", { filePath })).rejects.toThrow(
      "uploaded",
    );
    expect(ingest).not.toHaveBeenCalled();
  });

  it("serves the app at nested routes and nothing outside its folder", async () => {
    const page = await fetch(`${origin}/chat/abc`);
    expect(await page.text()).toContain('<base href="/" />');
    const status = await new Promise((resolve) => {
      request(
        { port: server.port, path: "/..%2f..%2fpackage.json", headers: { Host: "localhost" } },
        (res) => resolve(res.statusCode),
      ).end();
    });
    expect(status).toBe(404);
  });
});
