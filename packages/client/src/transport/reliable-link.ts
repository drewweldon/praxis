import { decodeWire, encodeWire } from "./wire-codec.js";

/**
 * Wire frames. `s` is the sender's sequence number, `a` the highest sequence
 * it has received from the peer.
 */
export type WireFrame =
  | { k: "hello"; a: number; resumed?: boolean }
  | { k: "msg"; s: number; a: number; p: unknown }
  | { k: "ack"; a: number };

const ACK_DELAY_MS = 250;

/**
 * ReliableLink — ordered, exactly-once delivery across socket reconnects.
 *
 * A phone drops its socket every time the screen locks. Each side keeps its
 * unacknowledged messages and replays them after the peer's `hello` says how
 * far it got, so in-flight calls and streams survive the gap.
 */
export class ReliableLink {
  private nextSeq = 1;
  private received = 0;
  private unacked: Array<{ s: number; p: unknown }> = [];
  private emit: ((text: string) => void) | null = null;
  private ackTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onMessage: (payload: unknown) => void) {}

  get pendingCount(): number {
    return this.unacked.length;
  }

  hello(resumed?: boolean): string {
    return encodeWire({ k: "hello", a: this.received, ...(resumed !== undefined && { resumed }) });
  }

  /** Attach a live socket and replay everything the peer has not received. */
  attach(emit: (text: string) => void, peerReceived: number): void {
    this.emit = emit;
    this.acknowledge(peerReceived);
    for (const { s, p } of this.unacked) this.emitMessage(s, p);
  }

  detach(): void {
    this.emit = null;
    if (this.ackTimer !== null) clearTimeout(this.ackTimer);
    this.ackTimer = null;
  }

  send(payload: unknown): void {
    const s = this.nextSeq++;
    this.unacked.push({ s, p: payload });
    this.emitMessage(s, payload);
  }

  receive(frame: Exclude<WireFrame, { k: "hello" }>): void {
    this.acknowledge(frame.a);
    if (frame.k === "ack") return;
    this.scheduleAck();
    if (frame.s <= this.received) return;
    this.received = frame.s;
    this.onMessage(frame.p);
  }

  private emitMessage(s: number, p: unknown): void {
    this.emit?.(encodeWire({ k: "msg", s, a: this.received, p }));
  }

  private acknowledge(upTo: number): void {
    this.unacked = this.unacked.filter(({ s }) => s > upTo);
  }

  private scheduleAck(): void {
    if (this.ackTimer !== null) return;
    this.ackTimer = setTimeout(() => {
      this.ackTimer = null;
      this.emit?.(encodeWire({ k: "ack", a: this.received }));
    }, ACK_DELAY_MS);
  }
}

export function parseFrame(text: string): WireFrame {
  return decodeWire(text) as WireFrame;
}
