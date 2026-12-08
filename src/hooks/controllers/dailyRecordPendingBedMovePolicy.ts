import type { DailyRecord, DailyRecordPatch } from '@/application/shared/dailyRecordCoreContracts';
import type { PatientData } from '@/services/contracts/patientServiceContracts';
import {
  hasActiveBedIdentity,
  isSameRelocatedPatient,
} from '@/services/repositories/conflictResolutionBedRelocationPolicy';

const WHOLE_BED_PATH_PATTERN = /^beds\.([^.]+)$/;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export interface PendingBedMovePair {
  sourceBedId: string;
  targetBedId: string;
  clearedSource: PatientData;
  movedTarget: PatientData;
}

export const isWholeBedPatchPath = (path: string): boolean => WHOLE_BED_PATH_PATTERN.test(path);

/**
 * Extracts whole-bed entries only when the patch represents an atomic bed move (at least one
 * occupied target bed paired with at least one cleared source bed). Single-bed clears or
 * unrelated full-bed replacements are intentionally excluded.
 */
export const extractTrackableBedMoveEntries = (
  patch: DailyRecordPatch
): Record<string, PatientData> => {
  const occupied: Array<[string, PatientData]> = [];
  const cleared: Array<[string, PatientData]> = [];

  Object.entries(patch as Record<string, unknown>).forEach(([path, value]) => {
    if (!WHOLE_BED_PATH_PATTERN.test(path) || !isPlainObject(value)) {
      return;
    }
    const patient = value as unknown as PatientData;
    if (hasActiveBedIdentity(patient)) {
      occupied.push([path, patient]);
    } else {
      cleared.push([path, patient]);
    }
  });

  if (occupied.length === 0 || cleared.length === 0) {
    return {};
  }

  return Object.fromEntries([...occupied, ...cleared]);
};

export const extractPendingBedMovePairs = (patch: DailyRecordPatch): PendingBedMovePair[] => {
  const occupied: Array<{ bedId: string; patient: PatientData }> = [];
  const cleared: Array<{ bedId: string; patient: PatientData }> = [];

  Object.entries(patch as Record<string, unknown>).forEach(([path, value]) => {
    const match = WHOLE_BED_PATH_PATTERN.exec(path);
    if (!match || !isPlainObject(value)) {
      return;
    }
    const bedId = match[1];
    const patient = value as unknown as PatientData;
    if (hasActiveBedIdentity(patient)) {
      occupied.push({ bedId, patient });
    } else {
      cleared.push({ bedId, patient });
    }
  });

  if (occupied.length !== 1 || cleared.length !== 1) {
    return [];
  }

  return [
    {
      sourceBedId: cleared[0].bedId,
      targetBedId: occupied[0].bedId,
      clearedSource: cleared[0].patient,
      movedTarget: occupied[0].patient,
    },
  ];
};

/**
 * Projects an in-flight bed move onto a stale incoming snapshot only while the incoming snapshot
 * still holds that same patient in `sourceBedId` and `targetBedId` is not occupied by a different
 * active patient.
 */
export const collectPendingBedMoveOverlay = (
  patch: DailyRecordPatch,
  incomingRecord: DailyRecord
): Record<string, unknown> => {
  const overlay: Record<string, unknown> = {};

  for (const move of extractPendingBedMovePairs(patch)) {
    const incomingSource = incomingRecord.beds[move.sourceBedId];
    const incomingTarget = incomingRecord.beds[move.targetBedId];
    const targetOccupiedByOther =
      hasActiveBedIdentity(incomingTarget) &&
      !isSameRelocatedPatient(incomingTarget, move.movedTarget);
    const targetBlocked = Boolean(incomingTarget?.isBlocked && !move.movedTarget.isBlocked);

    if (targetOccupiedByOther || targetBlocked) {
      continue;
    }

    if (isSameRelocatedPatient(incomingSource, move.movedTarget)) {
      overlay[`beds.${move.targetBedId}`] = move.movedTarget;
      overlay[`beds.${move.sourceBedId}`] = move.clearedSource;
    }
  }

  return overlay;
};

/**
 * Returns true when an incoming remote snapshot has either confirmed the bed move (patient is in
 * targetBedId and sourceBedId is empty) or superseded it (target occupied by another patient, or
 * patient no longer exists in source or target).
 */
export const isPendingBedMoveConfirmedOrSuperseded = (
  patch: DailyRecordPatch,
  incomingRecord: DailyRecord
): boolean => {
  const moves = extractPendingBedMovePairs(patch);
  if (moves.length === 0) {
    return true;
  }

  return moves.every(move => {
    const incomingSource = incomingRecord.beds[move.sourceBedId];
    const incomingTarget = incomingRecord.beds[move.targetBedId];
    const confirmed =
      isSameRelocatedPatient(incomingTarget, move.movedTarget) &&
      !hasActiveBedIdentity(incomingSource);
    const targetConflict =
      Boolean(incomingTarget?.isBlocked && !move.movedTarget.isBlocked) ||
      (hasActiveBedIdentity(incomingTarget) &&
        !isSameRelocatedPatient(incomingTarget, move.movedTarget));
    const sourceNoLongerHoldsPatient = !isSameRelocatedPatient(incomingSource, move.movedTarget);

    return confirmed || targetConflict || sourceNoLongerHoldsPatient;
  });
};
