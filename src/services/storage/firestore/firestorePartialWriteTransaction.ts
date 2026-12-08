import {
  collection,
  doc,
  runTransaction,
  Timestamp,
  type DocumentData,
  type DocumentReference,
  type UpdateData,
} from 'firebase/firestore';
import { createOperationalError } from '@/services/observability/operationalError';
import { recordOperationalErrorTelemetry } from '@/services/observability/operationalTelemetryOutcomeRecorder';
import { ConcurrencyError } from '@/services/storage/firestore/firestoreWriteSupport';
import { defaultFirestoreServiceRuntime } from '@/services/storage/firestore/firestoreServiceRuntime';
import type { FirestoreServiceRuntimePort } from '@/services/storage/firestore/ports/firestoreServiceRuntimePort';

const getRemoteLastUpdatedIso = (data: Record<string, unknown>): string | undefined => {
  const value = data.lastUpdated;
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }

  return typeof value === 'string' ? value : undefined;
};

/**
 * Applies a partial daily-record update inside a single atomic Firestore transaction:
 *   1. Reads authoritative server state
 *   2. Enforces strict CAS when expectedLastUpdated is provided
 *   3. Runs optional structural safety guard (e.g. target bed occupancy check on bed move)
 *   4. Writes pre-update history snapshot
 *   5. Commits the partial update (or merge-set if document does not exist yet)
 */
export const updateRecordPartialAtomically = async (
  docRef: DocumentReference,
  payload: Record<string, unknown>,
  expectedLastUpdated: string | undefined,
  conflictMessage: string,
  contextLabel: string,
  assertSafePartialUpdate?: (remoteData: Record<string, unknown>) => void,
  runtime: FirestoreServiceRuntimePort = defaultFirestoreServiceRuntime
): Promise<void> => {
  const db = runtime.getDb();

  await runTransaction(db, async transaction => {
    const snap = await transaction.get(docRef);

    if (snap.exists() && expectedLastUpdated) {
      const remoteLastUpdated = getRemoteLastUpdatedIso(snap.data() as Record<string, unknown>);
      if (remoteLastUpdated) {
        const drift =
          new Date(remoteLastUpdated).getTime() - new Date(expectedLastUpdated).getTime();
        if (drift > 0) {
          recordOperationalErrorTelemetry(
            'firestore',
            'atomic_partial_update_concurrency',
            createOperationalError({
              code: 'firestore_concurrency_conflict',
              message: conflictMessage,
              severity: 'warning',
              userSafeMessage: conflictMessage,
              context: {
                contextLabel,
                remoteLastUpdated,
                expectedLastUpdated,
                driftSeconds: Math.round(drift / 1000),
              },
            }),
            {
              code: 'firestore_concurrency_conflict',
              message: conflictMessage,
              severity: 'warning',
              userSafeMessage: conflictMessage,
            }
          );
          throw new ConcurrencyError(conflictMessage);
        }
      }
    }

    if (snap.exists()) {
      const remoteData = snap.data() as Record<string, unknown>;
      assertSafePartialUpdate?.(remoteData);

      const historyRef = doc(collection(docRef, 'history'), new Date().toISOString());
      transaction.set(historyRef, {
        ...remoteData,
        snapshotTimestamp: Timestamp.now(),
      });
      transaction.update(docRef, payload as UpdateData<DocumentData>);
      return;
    }

    transaction.set(docRef, payload, { merge: true });
  });
};
