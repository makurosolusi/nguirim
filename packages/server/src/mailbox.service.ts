import type { Side } from "@nguirim/shared";

const MAX_MESSAGES_PER_SIDE = 64;

export interface MailboxEntry {
  i: number;
  msg: unknown;
}

/** Per-side ordered message queues of one room with long-poll waiters. */
export class Mailbox {
  private queues: Record<Side, unknown[]> = { s: [], r: [] };
  private waiters: Record<Side, Set<() => void>> = { s: new Set(), r: new Set() };
  closed = false;

  /** Appends a message from `from` and wakes its readers; false when the queue is full. */
  post(from: Side, msg: unknown): boolean {
    const queue = this.queues[from];
    if (queue.length >= MAX_MESSAGES_PER_SIDE) return false;
    queue.push(msg);
    this.wake(from);
    return true;
  }

  /** Returns messages of `from` with index > `after`, waiting up to `pollMs` when there are none. */
  async read(
    from: Side,
    after: number,
    pollMs: number,
    signal?: AbortSignal,
  ): Promise<MailboxEntry[]> {
    const ready = this.since(from, after);
    if (ready.length > 0 || this.closed || signal?.aborted) return ready;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        this.waiters[from].delete(done);
        resolve();
      };
      const timer = setTimeout(done, pollMs);
      signal?.addEventListener("abort", done, { once: true });
      this.waiters[from].add(done);
    });
    return this.since(from, after);
  }

  /** Marks the mailbox closed and wakes every waiter. */
  close(): void {
    this.closed = true;
    this.wake("s");
    this.wake("r");
  }

  private since(from: Side, after: number): MailboxEntry[] {
    return this.queues[from].slice(after).map((msg, k) => ({ i: after + k + 1, msg }));
  }

  private wake(from: Side): void {
    for (const done of [...this.waiters[from]]) done();
  }
}
