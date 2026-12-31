import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseFrame, ReliableLink, type WireFrame } from "../transport/reliable-link.js";

type Hello = Extract<WireFrame, { k: "hello" }>;

function makePair() {
  const got: { a: unknown[]; b: unknown[] } = { a: [], b: [] };
  const a = new ReliableLink((p) => got.a.push(p));
  const b = new ReliableLink((p) => got.b.push(p));
  const deliver = (link: ReliableLink) => (text: string) => {
    const frame = parseFrame(text);
    if (frame.k !== "hello") link.receive(frame);
  };
  const received = (link: ReliableLink) => (parseFrame(link.hello()) as Hello).a;
  const connect = () => {
    const [fromA, fromB] = [received(a), received(b)];
    a.attach(deliver(b), fromB);
    b.attach(deliver(a), fromA);
  };
  return { a, b, got, connect };
}

describe("ReliableLink", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("delivers messages sent while disconnected, in order", () => {
    const { a, b, got, connect } = makePair();
    connect();
    b.send(1);
    a.detach();
    b.detach();
    b.send(2);
    b.send(3);
    connect();
    b.send(4);
    expect(got.a).toEqual([1, 2, 3, 4]);
  });

  it("does not redeliver messages whose acknowledgement was lost", () => {
    const { a, b, got, connect } = makePair();
    connect();
    b.send("once");
    a.detach(); // before the delayed ack fires
    b.detach();
    connect();
    expect(got.a).toEqual(["once"]);
  });

  it("drops acknowledged messages from the replay buffer", () => {
    const { b, connect } = makePair();
    connect();
    b.send("x");
    expect(b.pendingCount).toBe(1);
    vi.runAllTimers();
    expect(b.pendingCount).toBe(0);
  });
});
