import { createIpcTransport, type PraxisIpcBridge } from "./ipc.js";
import { parseFrame, ReliableLink } from "./reliable-link.js";
import type { ClientTransport } from "./types.js";

/** Messages the browser sends to the host. */
export type RemoteRequest =
  | { kind: "invoke"; id: number; channel: string; args: unknown[] }
  | { kind: "send"; channel: string; args: unknown[] };

/** Messages the host sends to the browser. */
export type RemoteResponse =
  | { kind: "result"; id: number; value: unknown }
  | { kind: "failure"; id: number; error: string }
  | { kind: "event"; channel: string; data: unknown };

export type ConnectionStatus = "connecting" | "connected" | "lost";

export interface WebSocketTransportOptions {
  /** Channels answered in the browser instead of on the host (e.g. file pickers). */
  localHandlers?: Record<string, (...args: unknown[]) => Promise<unknown>>;
  /**
   * `lost` means the host no longer holds this client's state (it restarted or
   * the client was away too long); in-flight calls cannot complete.
   */
  onStatus?: (status: ConnectionStatus) => void;
}

const RETRY_MIN_MS = 500;
const RETRY_MAX_MS = 5_000;
/** A socket that outlives a long suspension often looks open but is dead. */
const STALE_AFTER_HIDDEN_MS = 5_000;

export function createWebSocketBridge(
  url: string,
  options: WebSocketTransportOptions = {},
): PraxisIpcBridge {
  const clientId = randomId();
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const listeners = new Map<string, Set<(data: unknown) => void>>();
  let nextId = 1;
  let retryMs = RETRY_MIN_MS;
  let everConnected = false;
  let lost = false;
  let socket: WebSocket | null = null;

  const link = new ReliableLink((payload) => {
    const message = payload as RemoteResponse;
    if (message.kind === "event") {
      for (const listener of listeners.get(message.channel) ?? []) listener(message.data);
      return;
    }
    const call = pending.get(message.id);
    pending.delete(message.id);
    if (message.kind === "result") call?.resolve(message.value);
    else call?.reject(new Error(message.error));
  });

  const connect = (): void => {
    options.onStatus?.("connecting");
    const ws = new WebSocket(`${url}?client=${clientId}`);
    socket = ws;
    ws.onopen = () => ws.send(link.hello());
    ws.onmessage = (event) => {
      if (socket !== ws) return;
      const frame = parseFrame(event.data as string);
      if (frame.k !== "hello") {
        link.receive(frame);
        return;
      }
      if (everConnected && frame.resumed !== true) {
        lost = true;
        options.onStatus?.("lost");
        ws.close();
        return;
      }
      everConnected = true;
      retryMs = RETRY_MIN_MS;
      link.attach((text) => ws.send(text), frame.a);
      options.onStatus?.("connected");
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      link.detach();
      if (lost) return;
      options.onStatus?.("connecting");
      setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    };
  };

  const reconnectAfterSuspension = (): void => {
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (lost || Date.now() - hiddenAt < STALE_AFTER_HIDDEN_MS) return;
      if (socket?.readyState !== WebSocket.OPEN) return;
      const stale = socket;
      link.detach();
      connect();
      stale.close();
    });
  };

  connect();
  if (typeof document !== "undefined") reconnectAfterSuspension();

  return {
    invoke(channel, ...args) {
      const local = options.localHandlers?.[channel];
      if (local) return local(...args);
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        link.send({ kind: "invoke", id, channel, args } satisfies RemoteRequest);
      });
    },
    on(channel, listener) {
      const set = listeners.get(channel) ?? new Set();
      set.add(listener);
      listeners.set(channel, set);
      return () => {
        set.delete(listener);
        if (set.size === 0) listeners.delete(channel);
      };
    },
    send(channel, ...args) {
      link.send({ kind: "send", channel, args } satisfies RemoteRequest);
    },
  };
}

/** ClientTransport for a browser talking to a Praxis host over WebSocket. */
export function createWebSocketTransport(
  url: string,
  options?: WebSocketTransportOptions,
): ClientTransport {
  return createIpcTransport(createWebSocketBridge(url, options));
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
