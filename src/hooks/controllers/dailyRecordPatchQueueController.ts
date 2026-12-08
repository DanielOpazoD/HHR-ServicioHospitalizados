import type { QueryClient } from '@tanstack/react-query';
import type { DailyRecord, DailyRecordPatch } from '@/application/shared/dailyRecordCoreContracts';
import { applyPatches } from '@/utils/patchUtils';
import {
  getDailyRecordQueryKey,
  invalidateDailyRecordQuery,
} from '@/hooks/controllers/dailyRecordQueryController';
import type { DailyRecordQueryResult } from '@/services/repositories/contracts/dailyRecordQueries';
import {
  isDailyRecordWriteBlockedResult,
  type UpdatePartialDailyRecordResult,
} from '@/services/repositories/contracts/dailyRecordResults';
import { toRecordTimestamp } from '@/services/repositories/dailyRecordConsistencyPolicy';

interface DatePatchQueueState {
  tail: Promise<void>;
  pendingCount: number;
  latestConfirmedRecord?: DailyRecord;
}

const patchQueueByDate = new Map<string, DatePatchQueueState>();

/**
 * Serializes overlapping partial updates per date in FIFO order so rapid consecutive edits
 * (e.g., flushed diagnosis input immediately followed by a bed move) never race in parallel
 * against Firestore with stale `expectedLastUpdated` timestamps.
 */
export const runSerializedDailyRecordPatch = async <T extends UpdatePartialDailyRecordResult | null>(
  date: string,
  partial: DailyRecordPatch,
  fallbackBaseRecord: DailyRecord | undefined,
  executor: (effectiveBaseRecord: DailyRecord | undefined) => Promise<T>
): Promise<T> => {
  const existing = patchQueueByDate.get(date);
  const state: DatePatchQueueState = existing ?? {
    tail: Promise.resolve(),
    pendingCount: 0,
  };
  const priorTail = state.tail;
  const waitedForPriorPatch = state.pendingCount > 0;
  state.pendingCount += 1;
  patchQueueByDate.set(date, state);

  let releaseCurrent!: () => void;
  state.tail = new Promise<void>(resolve => {
    releaseCurrent = resolve;
  });

  try {
    if (waitedForPriorPatch) {
      await priorTail.catch(() => {});
    }

    const effectiveBaseRecord =
      waitedForPriorPatch && state.latestConfirmedRecord
        ? state.latestConfirmedRecord
        : fallbackBaseRecord;

    const result = await executor(effectiveBaseRecord);

    if (effectiveBaseRecord && !isDailyRecordWriteBlockedResult(result)) {
      const nextConfirmed = applyPatches(effectiveBaseRecord, partial);
      if (result?.confirmedLastUpdated) {
        nextConfirmed.lastUpdated = result.confirmedLastUpdated;
      }
      state.latestConfirmedRecord = nextConfirmed;
    }

    return result;
  } finally {
    state.pendingCount -= 1;
    if (state.pendingCount <= 0) {
      patchQueueByDate.delete(date);
    }
    releaseCurrent();
  }
};

/**
 * Aligns the cached query record's `lastUpdated` with the exact timestamp written to IndexedDB
 * and Firestore so the next back-to-back edit sends an exact matching `expectedLastUpdated`.
 */
export const syncConfirmedLastUpdatedInQueryCache = (
  queryClient: QueryClient,
  date: string,
  confirmedLastUpdated: string | undefined
): DailyRecord | null => {
  if (!confirmedLastUpdated) {
    return (
      queryClient.getQueryData<DailyRecordQueryResult>(getDailyRecordQueryKey(date))?.record ?? null
    );
  }

  let updatedRecord: DailyRecord | null = null;
  queryClient.setQueryData<DailyRecordQueryResult>(getDailyRecordQueryKey(date), previous => {
    if (!previous?.record) {
      return previous;
    }
    const confirmedMs = toRecordTimestamp(confirmedLastUpdated);
    const currentMs = toRecordTimestamp(previous.record.lastUpdated);
    if (confirmedMs <= 0 || currentMs > confirmedMs) {
      updatedRecord = previous.record;
      return previous;
    }
    updatedRecord = {
      ...previous.record,
      lastUpdated: confirmedLastUpdated,
    };
    return {
      ...previous,
      record: updatedRecord,
    };
  });

  return updatedRecord;
};

export const reconcilePatchSuccessInQueryCache = (
  queryClient: QueryClient,
  date: string,
  result: UpdatePartialDailyRecordResult | null | undefined
): DailyRecord | null => {
  if (result?.autoMerged) {
    invalidateDailyRecordQuery(queryClient, date);
  }
  return syncConfirmedLastUpdatedInQueryCache(queryClient, date, result?.confirmedLastUpdated);
};

export const clearDailyRecordPatchQueueForTests = (): void => {
  patchQueueByDate.clear();
};
