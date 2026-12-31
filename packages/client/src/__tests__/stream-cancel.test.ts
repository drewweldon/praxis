import { expect, it, vi } from "vitest";
import { createIpcTransport, type PraxisIpcBridge } from "../index.js";

it("ends a read that is already waiting when the stream is cancelled", async () => {
  const send = vi.fn();
  const bridge = {
    invoke: () => new Promise(() => {}),
    on: () => () => {},
    send,
  } as unknown as PraxisIpcBridge;
  const events = createIpcTransport(bridge).stream("praxis.session.send")[Symbol.asyncIterator]();

  const waiting = events.next();
  await events.return?.();

  expect(await waiting).toEqual({ done: true, value: undefined });
  expect(send).toHaveBeenCalledWith("praxis.session.send.cancel", expect.any(String));
});
