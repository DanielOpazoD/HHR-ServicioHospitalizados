import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hospitalDB } from '@/services/storage/indexedDBService';

const { mockAuthorityCallable } = vi.hoisted(() => ({
  mockAuthorityCallable: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('firebase/firestore', async importOriginal => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    setDoc: vi.fn().mockResolvedValue(undefined),
    getDoc: vi.fn().mockResolvedValue({ exists: () => false, data: () => undefined }),
  };
});

vi.mock('@/services/storage/firestore/firestoreShared', async importOriginal => {
  const actual =
    await importOriginal<typeof import('@/services/storage/firestore/firestoreShared')>();
  return {
    ...actual,
    getRecordDocRef: vi.fn(() => ({ id: 'sync-replay-safety-ref' })),
    sanitizeForFirestore: vi.fn(value => value),
  };
});

vi.mock('@/services/storage/firestore/dailyRecordAuthorityCallableClient', () => ({
  saveDailyRecordWithClinicalAuthorityCallable: (...args: unknown[]) =>
    mockAuthorityCallable(...args),
}));

import { getDoc, setDoc } from 'firebase/firestore';
import { processSyncQueue, queueSyncTask } from '@/services/storage/sync';
import type { DailyRecord } from '@/types/domain/dailyRecord';

const makeRecord = (date: string, lastUpdated: string): DailyRecord => ({
  date,
  beds: {},
  discharges: [],
  transfers: [],
  cma: [],
  lastUpdated,
  nurses: [],
  activeExtraBeds: [],
});

const makePatient = (bedId: string, patientName: string, rut: string): DailyRecord['beds'][string] =>
  ({
    bedId,
    patientName,
    rut,
    age: '40a',
    pathology: 'Diagnóstico',
    specialty: 'Medicina',
    status: 'Estable',
    admissionDate: '2026-05-10',
    isBlocked: false,
    bedMode: 'Cama',
    hasCompanionCrib: false,
    hasWristband: true,
    devices: [],
    surgicalComplication: false,
    isUPC: false,
  }) as DailyRecord['beds'][string];

describe('firestoreSyncTransport outbox replay safety', () => {
  beforeEach(async () => {
    await hospitalDB.syncQueue.clear();
    vi.clearAllMocks();
    mockAuthorityCallable.mockClear();
    delete (import.meta.env as Record<string, string | undefined>).VITE_DAILY_RECORD_AUTHORITY_MODE;
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  });

  it('blocks direct outbox replay as CONFLICT if it would erase a remote patient without movement or relocation', async () => {
    const remote = makeRecord('2026-05-10', '2026-05-10T10:00:00.000Z');
    remote.beds.R1 = makePatient('R1', 'Paciente Uno', '11.111.111-1');
    remote.beds.R2 = makePatient('R2', 'Paciente Remoto Nuevo', '22.222.222-2');

    // Local copy is newer by timestamp but missing R2 without any discharge/transfer/move.
    const local = makeRecord('2026-05-10', '2026-05-10T10:05:00.000Z');
    local.beds.R1 = makePatient('R1', 'Paciente Uno', '11.111.111-1');
    local.beds.R2 = makePatient('R2', '', '');

    vi.mocked(getDoc).mockResolvedValue({
      exists: () => true,
      data: () => remote as unknown as Record<string, unknown>,
    } as Awaited<ReturnType<typeof getDoc>>);

    await queueSyncTask('UPDATE_DAILY_RECORD', local, {
      contexts: ['clinical'],
      origin: 'full_save_retry',
      syncContract: {
        expectedVersion: '2026-05-10T10:00:00.000Z',
        changedPaths: ['*'],
        mutationId: 'mut-stale-erasure',
      },
    });

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    await processSyncQueue();

    expect(setDoc).not.toHaveBeenCalled();
    const [task] = await hospitalDB.syncQueue.toArray();
    expect(task.status).toBe('CONFLICT');
    expect(task.error).toContain('Paciente Remoto Nuevo');
  });

  it('merges disjoint handoff updates and preserves the syncContract expectedVersion for enforced callable replay', async () => {
    const remote = makeRecord('2026-05-11', '2026-05-11T10:20:00.000Z');
    remote.beds.R1 = makePatient('R1', 'Paciente Uno', '11.111.111-1');
    remote.beds.R1.handoffNoteDayShift = 'Nota día remota';

    const local = makeRecord('2026-05-11', '2026-05-11T10:10:00.000Z');
    local.beds.R1 = makePatient('R1', 'Paciente Uno', '11.111.111-1');
    local.beds.R1.handoffNoteNightShift = 'Nota noche local';

    vi.mocked(getDoc).mockResolvedValue({
      exists: () => true,
      data: () => remote as unknown as Record<string, unknown>,
    } as Awaited<ReturnType<typeof getDoc>>);

    (import.meta.env as Record<string, string | undefined>).VITE_DAILY_RECORD_AUTHORITY_MODE =
      'enforced';

    await queueSyncTask('UPDATE_DAILY_RECORD', local, {
      contexts: ['handoff'],
      origin: 'partial_update_retry',
      syncContract: {
        expectedVersion: '2026-05-11T10:00:00.000Z',
        changedPaths: ['beds.R1.handoffNoteNightShift'],
        mutationId: 'mut-merged-callable',
      },
    });

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    await processSyncQueue();

    expect(mockAuthorityCallable).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedLastUpdated: '2026-05-11T10:00:00.000Z',
        mode: 'enforced',
        record: expect.objectContaining({
          beds: expect.objectContaining({
            R1: expect.objectContaining({
              handoffNoteDayShift: 'Nota día remota',
              handoffNoteNightShift: 'Nota noche local',
            }),
          }),
        }),
      })
    );
    await expect(hospitalDB.syncQueue.toArray()).resolves.toHaveLength(0);
  });
});
