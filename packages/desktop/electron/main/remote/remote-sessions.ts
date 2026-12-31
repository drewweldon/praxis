import { tmpdir } from "node:os";
import path from "node:path";
import { ReliableLink, type RemoteRequest, type RemoteResponse } from "@praxis/client";
import type { Logger } from "@praxis/core/types";
import { redactSecrets } from "@praxis/core/types";
import type { ChannelFn } from "../channel-registry.js";
import { removeUpload, UPLOAD_DIR_PREFIX } from "./uploads.js";

export interface ChannelRegistry {
  handlers: ReadonlyMap<string, ChannelFn>;
  listeners: ReadonlyMap<string, ChannelFn>;
}

/** How long a disconnected client's in-flight work and replay buffer are kept. */
const DETACHED_TTL_MS = 10 * 60_000;
const MAX_BUFFERED_MESSAGES = 10_000;

/** Handlers that open a window on the host, where a remote user cannot see it. */
const HOST_ONLY_CHANNELS = new Set([
  "praxis.ingest.pickFile",
  "praxis.ingest.pickPaths",
  "praxis.shell.openExternal",
]);

/** Work worth finishing after its client is gone; the result is persisted. */
const OUTLIVES_CLIENT = new Set(["praxis.session.send", "praxis.session.resume", "praxis.ingest"]);

const PASTE_DIR_PREFIX = "praxis-paste-";

interface RemoteSession {
  readonly link: ReliableLink;
  /** streamId → channel base */
  readonly streams: Map<string, string>;
  socketToken: symbol | null;
  expiry: ReturnType<typeof setTimeout> | null;
}

export interface Attachment {
  receive: ReliableLink["receive"];
  detach: () => void;
}

/**
 * RemoteSessions — runs browser requests against the registered IPC handlers
 * and routes stream events back to whichever client started the stream.
 */
export class RemoteSessions {
  private readonly sessions = new Map<string, RemoteSession>();
  private readonly streamOwners = new Map<string, RemoteSession>();

  constructor(
    private readonly registry: ChannelRegistry,
    private readonly localWebContents: () => Electron.WebContents | null,
    private readonly log: Logger,
  ) {}

  /**
   * Stands in for the desktop window's WebContents getter. Handlers only use
   * `isDestroyed` and `send`; events for remote streams go to their owner and
   * everything else reaches the window.
   */
  readonly webContentsGetter = (): Electron.WebContents =>
    ({
      isDestroyed: () => false,
      send: (channel: string, data: unknown) => {
        const owner = this.streamOwners.get(channel.slice(channel.lastIndexOf(".") + 1));
        if (owner) {
          this.reply(owner, { kind: "event", channel, data });
          return;
        }
        const window = this.localWebContents();
        if (window && !window.isDestroyed()) window.send(channel, data);
      },
    }) as unknown as Electron.WebContents;

  /** Bind a socket to its client, resuming earlier state when it still exists. */
  attach(clientId: string, peerReceived: number, emit: (text: string) => void): Attachment {
    const existing = this.sessions.get(clientId);
    const session = existing ?? this.create(clientId);
    if (session.expiry !== null) clearTimeout(session.expiry);
    session.expiry = null;
    const token = Symbol(clientId);
    session.socketToken = token;
    emit(session.link.hello(existing !== undefined));
    session.link.attach(emit, peerReceived);
    return {
      receive: (frame) => session.link.receive(frame),
      detach: () => {
        // A newer socket may already have taken over this client.
        if (session.socketToken !== token) return;
        session.socketToken = null;
        session.link.detach();
        session.expiry = setTimeout(() => this.dispose(clientId), DETACHED_TTL_MS);
      },
    };
  }

  shutdown(): void {
    for (const clientId of [...this.sessions.keys()]) this.dispose(clientId);
  }

  private create(clientId: string): RemoteSession {
    const session: RemoteSession = {
      link: new ReliableLink((payload) => this.dispatch(session, payload as RemoteRequest)),
      streams: new Map(),
      socketToken: null,
      expiry: null,
    };
    this.sessions.set(clientId, session);
    return session;
  }

  private dispose(clientId: string): void {
    const session = this.sessions.get(clientId);
    if (!session) return;
    if (session.expiry !== null) clearTimeout(session.expiry);
    session.link.detach();
    this.sessions.delete(clientId);
    for (const [streamId, base] of session.streams) {
      if (!OUTLIVES_CLIENT.has(base)) this.notify(`${base}.cancel`, [streamId]);
    }
  }

  private dispatch(session: RemoteSession, request: RemoteRequest): void {
    if (request.kind === "send") {
      this.notify(request.channel, request.args);
      return;
    }
    void this.invoke(session, request.channel, request.args).then(
      (value) => this.reply(session, { kind: "result", id: request.id, value }),
      (err: unknown) =>
        this.reply(session, {
          kind: "failure",
          id: request.id,
          error: redactSecrets(err instanceof Error ? err.message : String(err)),
        }),
    );
  }

  private notify(channel: string, args: unknown[]): void {
    void this.registry.listeners.get(channel)?.(undefined as never, ...args);
  }

  private async invoke(session: RemoteSession, channel: string, args: unknown[]): Promise<unknown> {
    const handler = this.registry.handlers.get(channel);
    if (!handler || HOST_ONLY_CHANNELS.has(channel)) {
      throw new Error(`Not available from another device: ${channel}`);
    }
    const streamId = args[0];
    if (!channel.endsWith(".start") || typeof streamId !== "string") {
      return handler(undefined as never, ...args);
    }

    const base = channel.slice(0, -".start".length);
    const ingestPath = base === "praxis.ingest" ? requireRemoteFile(args[1]) : null;
    session.streams.set(streamId, base);
    this.streamOwners.set(streamId, session);
    try {
      // `.start` handlers settle only once their stream has ended.
      return await handler(undefined as never, ...args);
    } finally {
      session.streams.delete(streamId);
      this.streamOwners.delete(streamId);
      if (ingestPath !== null) removeUpload(ingestPath);
    }
  }

  private reply(session: RemoteSession, message: RemoteResponse): void {
    // Dropping the session makes its client reload rather than miss messages.
    if (session.link.pendingCount > MAX_BUFFERED_MESSAGES) {
      for (const [clientId, candidate] of this.sessions) {
        if (candidate !== session) continue;
        this.log.warn("remote.buffer_overflow", { clientId });
        this.dispose(clientId);
      }
      return;
    }
    session.link.send(message);
  }
}

/** Remote clients may ingest only what they uploaded or pasted, not any host file. */
function requireRemoteFile(request: unknown): string {
  const filePath = (request as { filePath?: unknown } | undefined)?.filePath;
  if (typeof filePath === "string") {
    const [dir, name, ...rest] = path.relative(tmpdir(), path.resolve(filePath)).split(path.sep);
    const owned = dir?.startsWith(UPLOAD_DIR_PREFIX) || dir?.startsWith(PASTE_DIR_PREFIX);
    if (owned && name && rest.length === 0) return path.resolve(filePath);
  }
  throw new Error("Only files uploaded from this device can be added");
}
