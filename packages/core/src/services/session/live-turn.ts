import type { EngineEvent } from "../../types/index.js";

/**
 * LiveTurn — the events of a turn that is still running.
 *
 * The caller that started a turn may go away (a phone reloads its page) while
 * the turn carries on. Holding the events until it ends lets a later caller
 * follow the turn from its beginning.
 */
export class LiveTurn {
  private readonly events: EngineEvent[] = [];
  private readonly controller = new AbortController();
  private waiting: Array<() => void> = [];
  private finished = false;

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  cancel(): void {
    this.controller.abort();
  }

  publish(event: EngineEvent): void {
    this.events.push(event);
    this.wake();
  }

  finish(): void {
    this.finished = true;
    this.wake();
  }

  /** Every event so far, then each new one until the turn ends. */
  async *follow(): AsyncIterable<EngineEvent> {
    let next = 0;
    while (true) {
      const event = this.events[next];
      if (event !== undefined) {
        next++;
        yield event;
        continue;
      }
      if (this.finished) return;
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
  }

  private wake(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const resolve of waiting) resolve();
  }
}
