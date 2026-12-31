export { createPraxisClient } from "./client.js";
export type { IpcStreamMessage, PraxisIpcBridge } from "./transport/ipc.js";
export { createIpcTransport, IpcStreamError } from "./transport/ipc.js";
export type { WireFrame } from "./transport/reliable-link.js";
export { parseFrame, ReliableLink } from "./transport/reliable-link.js";
export type { ClientTransport } from "./transport/types.js";
export type {
  ConnectionStatus,
  RemoteRequest,
  RemoteResponse,
  WebSocketTransportOptions,
} from "./transport/websocket.js";
export { createWebSocketBridge, createWebSocketTransport } from "./transport/websocket.js";
export { decodeWire, encodeWire } from "./transport/wire-codec.js";
