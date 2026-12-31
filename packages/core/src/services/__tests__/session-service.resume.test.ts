import { describe, expect, it, vi } from "vitest";
import { useTempDb } from "../../../../../tests/helpers/db-setup.js";
import {
  inMemorySecretStorage,
  noopDocumentScopes,
  noopLockService,
  noopLogger,
} from "../../../../../tests/helpers/mocks.js";
import { openDb } from "../../db/index.js";
import type { Engine, EngineEvent, Mode, SessionId } from "../../types/index.js";
import { SessionServiceImpl } from "../session-service.js";
import type { ServiceDeps } from "../types.js";

const dbCtx = useTempDb();

const teach: Mode = {
  id: "teach",
  label: "Teach",
  displayName: "teach",
  description: "Open tutoring session.",
  requiredRole: "student",
  uiSurface: "chat",
  toolNames: [],
  promptFragments: [],
};

const partial = (content: string): EngineEvent => ({
  type: "model_message",
  content,
  partial: true,
});

/** A service whose engine says "one", waits for `release`, then says "two". */
async function startPausedTurn(): Promise<{
  service: SessionServiceImpl;
  sessionId: SessionId;
  sender: AsyncIterator<EngineEvent>;
  release: () => void;
}> {
  let release = (): void => {};
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  const engine: Engine = {
    id: "claude-code",
    kind: "looped",
    health: vi.fn(),
    open: async () => ({
      id: "engine-session",
      send: async function* () {
        yield partial("one");
        await paused;
        yield partial("two");
      },
      close: async () => {},
    }),
  };
  const service = new SessionServiceImpl({
    db: openDb({ path: dbCtx.dbPath }).db,
    log: noopLogger(),
    modes: new Map([["teach", teach]]),
    toolDefinitions: [],
    toolServices: {
      documentScopes: noopDocumentScopes(),
    } as unknown as ServiceDeps["toolServices"],
    lockService: noopLockService(),
    engineFactory: () => engine,
    secretStorage: inMemorySecretStorage(),
  });
  const { sessionId } = await service.start({ modeId: "teach" });
  const sender = service.send(sessionId, "hello")[Symbol.asyncIterator]();
  await sender.next(); // user_message
  await sender.next(); // "one"
  return { service, sessionId, sender, release };
}

async function drain(iterator: AsyncIterator<EngineEvent>): Promise<EngineEvent[]> {
  const events: EngineEvent[] = [];
  for (let r = await iterator.next(); !r.done; r = await iterator.next()) events.push(r.value);
  return events;
}

describe("SessionServiceImpl.resume", () => {
  it("replays the running turn from its start, follows it live, then goes idle", async () => {
    const { service, sessionId, sender, release } = await startPausedTurn();
    const resumed = service.resume(sessionId)[Symbol.asyncIterator]();

    expect((await resumed.next()).value).toEqual({ type: "user_message", content: "hello" });
    expect((await resumed.next()).value).toEqual(partial("one"));

    const rest = drain(resumed);
    release();
    await drain(sender);
    expect(await rest).toEqual([partial("two")]);
    expect(await drain(service.resume(sessionId)[Symbol.asyncIterator]())).toEqual([]);
  });

  it("cancels the turn when the resumed stream is cancelled", async () => {
    const { service, sessionId, sender, release } = await startPausedTurn();
    const controller = new AbortController();
    const resumed = drain(service.resume(sessionId, controller.signal)[Symbol.asyncIterator]());

    // Let the resumed stream catch up before cancelling it.
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    release();

    const interrupted = { type: "interrupted", reason: "user_cancel" };
    expect((await drain(sender)).at(-1)).toEqual(interrupted);
    expect((await resumed).at(-1)).toEqual(interrupted);
  });
});
