import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSyncQueueRetryScheduler,
  resolveEarliestPendingWakeupAt,
} from '@/services/storage/sync/syncQueueRetryScheduler';
import type { SyncTask } from '@/services/storage/syncQueueTypes';

const makeTask = (overrides: Partial<SyncTask> = {}): SyncTask => ({
  id: 1,
  opId: 'test-op-1',
  type: 'UPDATE_DAILY_RECORD',
  payload: {},
  timestamp: 1_000,
  retryCount: 0,
  status: 'PENDING',
  ...overrides,
});

describe('syncQueueRetryScheduler', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('picks the earliest future wakeup across nextAttemptAt and preOutboxHoldUntil for PENDING tasks', () => {
    const tasks = [
      makeTask({ id: 1, status: 'FAILED', nextAttemptAt: 1_500 }),
      makeTask({ id: 2, status: 'PENDING', nextAttemptAt: 5_000 }),
      makeTask({ id: 3, status: 'PENDING', nextAttemptAt: 2_000, preOutboxHoldUntil: 3_500 }),
    ];

    expect(resolveEarliestPendingWakeupAt(tasks, 1_000)).toBe(3_500);
    expect(resolveEarliestPendingWakeupAt([makeTask({ status: 'CONFLICT' })], 1_000)).toBeNull();
  });

  it('automatically fires onWakeup once the backoff window expires and cancels cleanly on clear', () => {
    vi.useFakeTimers();
    const onWakeup = vi.fn();
    const scheduler = createSyncQueueRetryScheduler(onWakeup);

    scheduler.scheduleFromTasks([makeTask({ nextAttemptAt: 2_500 })], 1_000);
    vi.advanceTimersByTime(1_400);
    expect(onWakeup).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(onWakeup).toHaveBeenCalledTimes(1);

    // Clearing a pending timer prevents it from firing.
    scheduler.scheduleFromTasks([makeTask({ nextAttemptAt: 5_000 })], 3_000);
    scheduler.clear();
    vi.advanceTimersByTime(5_000);
    expect(onWakeup).toHaveBeenCalledTimes(1);
  });
});
