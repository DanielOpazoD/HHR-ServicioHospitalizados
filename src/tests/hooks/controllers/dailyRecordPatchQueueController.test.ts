import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataFactory } from '@/tests/factories/DataFactory';
import { createUpdatePartialDailyRecordResult } from '@/services/repositories/contracts/dailyRecordResults';
import {
  clearDailyRecordPatchQueueForTests,
  reconcilePatchSuccessInQueryCache,
  runSerializedDailyRecordPatch,
  syncConfirmedLastUpdatedInQueryCache,
} from '@/hooks/controllers/dailyRecordPatchQueueController';
import { getDailyRecordQueryKey } from '@/hooks/controllers/dailyRecordQueryController';
import { createDailyRecordQueryResult } from '@/services/repositories/contracts/dailyRecordQueries';
import { createTestQueryClient } from '@/tests/utils/queryClientTestUtils';
import type { DailyRecord } from '@/types/domain/dailyRecord';

describe('dailyRecordPatchQueueController', () => {
  afterEach(() => {
    clearDailyRecordPatchQueueForTests();
  });

  it('serializes overlapping patches per date and forwards Patch 1 state + confirmedLastUpdated to Patch 2', async () => {
    const date = '2026-05-16';
    const initialRecord = DataFactory.createMockDailyRecord(date, {
      lastUpdated: '2026-05-16T10:00:00.000Z',
    });
    initialRecord.beds.R1 = DataFactory.createMockPatient('R1', {
      patientName: 'Paciente Uno',
      pathology: 'Inicial',
    });

    let releaseFirstPatch!: () => void;
    const executionOrder: string[] = [];
    const seenBases: Array<DailyRecord | undefined> = [];

    const firstPromise = runSerializedDailyRecordPatch(
      date,
      { 'beds.R1.pathology': 'Neumonía actualizada' },
      initialRecord,
      async baseRecord => {
        executionOrder.push('start-1');
        seenBases.push(baseRecord);
        await new Promise<void>(resolve => {
          releaseFirstPatch = resolve;
        });
        executionOrder.push('end-1');
        return createUpdatePartialDailyRecordResult({
          date,
          outcome: 'clean',
          savedLocally: true,
          updatedRemotely: true,
          queuedForRetry: false,
          autoMerged: false,
          patchedFields: 1,
          confirmedLastUpdated: '2026-05-16T10:00:05.000Z',
        });
      }
    );

    const secondPromise = runSerializedDailyRecordPatch(
      date,
      { 'beds.R1.status': 'Grave' as never },
      initialRecord,
      async baseRecord => {
        executionOrder.push('start-2');
        seenBases.push(baseRecord);
        executionOrder.push('end-2');
        return createUpdatePartialDailyRecordResult({
          date,
          outcome: 'clean',
          savedLocally: true,
          updatedRemotely: true,
          queuedForRetry: false,
          autoMerged: false,
          patchedFields: 1,
          confirmedLastUpdated: '2026-05-16T10:00:06.000Z',
        });
      }
    );

    // Wait a microtask to ensure second patch did not start before first finished.
    await Promise.resolve();
    expect(executionOrder).toEqual(['start-1']);

    releaseFirstPatch();
    await Promise.all([firstPromise, secondPromise]);

    expect(executionOrder).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
    expect(seenBases[0]?.lastUpdated).toBe('2026-05-16T10:00:00.000Z');
    expect(seenBases[1]?.lastUpdated).toBe('2026-05-16T10:00:05.000Z');
    expect(seenBases[1]?.beds.R1.pathology).toBe('Neumonía actualizada');
  });

  it('aligns cached query lastUpdated with confirmedLastUpdated without clobbering newer timestamps', () => {
    const date = '2026-05-16';
    const queryClient = createTestQueryClient();
    const record = DataFactory.createMockDailyRecord(date, {
      lastUpdated: '2026-05-16T10:00:00.000Z',
    });
    queryClient.setQueryData(
      getDailyRecordQueryKey(date),
      createDailyRecordQueryResult(record, {
        date,
        availabilityState: 'resolved',
        consistencyState: 'local_only',
        sourceOfTruth: 'local',
        retryability: 'not_applicable',
        recoveryAction: 'none',
        conflictSummary: null,
        observabilityTags: ['daily_record', 'read'],
        repairApplied: false,
      })
    );

    const synced = syncConfirmedLastUpdatedInQueryCache(
      queryClient,
      date,
      '2026-05-16T10:00:04.000Z'
    );
    expect(synced?.lastUpdated).toBe('2026-05-16T10:00:04.000Z');

    // Stale older confirmed timestamp must not roll back a newer cache timestamp.
    const unchanged = syncConfirmedLastUpdatedInQueryCache(
      queryClient,
      date,
      '2026-05-16T10:00:01.000Z'
    );
    expect(unchanged?.lastUpdated).toBe('2026-05-16T10:00:04.000Z');
    expect(vi.isMockFunction(syncConfirmedLastUpdatedInQueryCache)).toBe(false);
  });

  it('invalidates the query cache immediately when a patch recovers via auto_merged', () => {
    const date = '2026-05-16';
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const record = DataFactory.createMockDailyRecord(date, {
      lastUpdated: '2026-05-16T10:00:00.000Z',
    });
    queryClient.setQueryData(
      getDailyRecordQueryKey(date),
      createDailyRecordQueryResult(record, {
        date,
        availabilityState: 'resolved',
        consistencyState: 'local_only',
        sourceOfTruth: 'local',
        retryability: 'not_applicable',
        recoveryAction: 'none',
        conflictSummary: null,
        observabilityTags: ['daily_record', 'read'],
        repairApplied: false,
      })
    );

    reconcilePatchSuccessInQueryCache(
      queryClient,
      date,
      createUpdatePartialDailyRecordResult({
        date,
        outcome: 'auto_merged',
        savedLocally: true,
        updatedRemotely: false,
        queuedForRetry: true,
        autoMerged: true,
        patchedFields: 1,
      })
    );

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: getDailyRecordQueryKey(date) });
  });
});
