import type { SyncTask } from '@/services/storage/syncQueueTypes';

const MIN_RETRY_WAKEUP_DELAY_MS = 50;
const MAX_RETRY_WAKEUP_DELAY_MS = 60_000;

export const resolveEarliestPendingWakeupAt = (tasks: SyncTask[], now: number): number | null => {
  let earliestWakeAt: number | null = null;

  for (const task of tasks) {
    if (task.status !== 'PENDING') {
      continue;
    }

    const wakeAt = Math.max(task.nextAttemptAt || 0, task.preOutboxHoldUntil || 0);
    if (wakeAt <= now) {
      return now + MIN_RETRY_WAKEUP_DELAY_MS;
    }
    if (earliestWakeAt === null || wakeAt < earliestWakeAt) {
      earliestWakeAt = wakeAt;
    }
  }

  return earliestWakeAt;
};

/**
 * Coordinates a single unref'd timer so failed or deferred outbox tasks wake up automatically
 * when their backoff/hold window expires, even if `navigator.onLine` never toggles.
 */
export const createSyncQueueRetryScheduler = (onWakeup: () => void) => {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = (): void => {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
      timer = null;
    }
  };

  const scheduleFromTasks = (tasks: SyncTask[], now: number): void => {
    clear();
    const earliestWakeAt = resolveEarliestPendingWakeupAt(tasks, now);
    if (earliestWakeAt === null) {
      return;
    }

    const delayMs = Math.min(
      Math.max(MIN_RETRY_WAKEUP_DELAY_MS, earliestWakeAt - now),
      MAX_RETRY_WAKEUP_DELAY_MS
    );
    timer = globalThis.setTimeout(() => {
      timer = null;
      onWakeup();
    }, delayMs);
    (timer as { unref?: () => void }).unref?.();
  };

  return { clear, scheduleFromTasks };
};
