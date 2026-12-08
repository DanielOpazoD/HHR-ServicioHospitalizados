import type { DailyRecord } from '@/types/domain/dailyRecord';
import type { PatientData } from '@/services/contracts/patientServiceContracts';
import { LEGACY_EPISODE_ID_PREFIX } from '@/application/patient-flow/clinicalEpisodeIdPolicy';
import type { ConflictResolutionTraceContext } from '@/services/repositories/conflictResolutionTrace';
import { normalizeClinicalCribObject } from '@/shared/census/clinicalCribPolicy';

export interface BedRelocationPair {
  sourceBedId: string;
  targetBedId: string;
}

const normalizeIdentityText = (value: unknown): string =>
  String(value || '')
    .trim()
    .toLowerCase();

const normalizeRut = (value: unknown): string =>
  normalizeIdentityText(value).replace(/[^0-9k]/g, '');

const isCanonicalEpisodeId = (value: string): boolean =>
  Boolean(value && !value.startsWith(LEGACY_EPISODE_ID_PREFIX));

export const hasActiveBedIdentity = (patient: PatientData | undefined): boolean =>
  Boolean(
    patient && (normalizeIdentityText(patient.patientName) || normalizeIdentityText(patient.rut))
  );

export const isSameRelocatedPatient = (
  left: PatientData | undefined,
  right: PatientData | undefined
): boolean => {
  if (!hasActiveBedIdentity(left) || !hasActiveBedIdentity(right)) {
    return false;
  }

  const leftEpisode = normalizeIdentityText(left?.clinicalEpisodeId);
  const rightEpisode = normalizeIdentityText(right?.clinicalEpisodeId);
  if (isCanonicalEpisodeId(leftEpisode) && isCanonicalEpisodeId(rightEpisode)) {
    return leftEpisode === rightEpisode;
  }

  const leftRut = normalizeRut(left?.rut);
  const rightRut = normalizeRut(right?.rut);
  if (leftRut && rightRut) {
    return leftRut === rightRut;
  }

  const leftName = normalizeIdentityText(left?.patientName);
  const rightName = normalizeIdentityText(right?.patientName);
  if (!leftName || !rightName || leftName !== rightName) {
    return false;
  }

  const leftAdmission = normalizeIdentityText(left?.admissionDate);
  const rightAdmission = normalizeIdentityText(right?.admissionDate);
  if (leftAdmission && rightAdmission) {
    return leftAdmission === rightAdmission;
  }

  return true;
};

export const findBedRelocations = (
  fromBeds: Record<string, PatientData | undefined> | undefined,
  toBeds: Record<string, PatientData | undefined> | undefined,
  candidateBedIds?: Set<string>
): BedRelocationPair[] => {
  if (!fromBeds || !toBeds) {
    return [];
  }

  const allBedIds = Array.from(new Set([...Object.keys(fromBeds), ...Object.keys(toBeds)]));
  const filteredBedIds = candidateBedIds
    ? allBedIds.filter(bedId => candidateBedIds.has(bedId))
    : allBedIds;

  const claimedTargets = new Set<string>();
  const relocations: BedRelocationPair[] = [];

  for (const sourceBedId of filteredBedIds) {
    const fromSource = fromBeds[sourceBedId];
    const toSource = toBeds[sourceBedId];
    if (!hasActiveBedIdentity(fromSource) || hasActiveBedIdentity(toSource)) {
      continue;
    }

    const targetBedId = filteredBedIds.find(candidateTargetBedId => {
      if (candidateTargetBedId === sourceBedId || claimedTargets.has(candidateTargetBedId)) {
        return false;
      }
      const toTarget = toBeds[candidateTargetBedId];
      if (!hasActiveBedIdentity(toTarget)) {
        return false;
      }
      if (!isSameRelocatedPatient(fromSource, toTarget)) {
        return false;
      }
      const fromTarget = fromBeds[candidateTargetBedId];
      return !isSameRelocatedPatient(fromTarget, toTarget);
    });

    if (targetBedId) {
      claimedTargets.add(targetBedId);
      relocations.push({ sourceBedId, targetBedId });
    }
  }

  return relocations;
};

const mergeById = <T>(primary: T[] = [], secondary: T[] = []): T[] => {
  const byId = new Map<string, T>();
  const order: string[] = [];
  const append = (item: T) => {
    const key =
      item && typeof item === 'object' && 'id' in item
        ? String((item as { id?: string | number }).id ?? JSON.stringify(item))
        : JSON.stringify(item);
    if (!byId.has(key)) {
      order.push(key);
    }
    byId.set(key, item);
  };
  secondary.forEach(append);
  primary.forEach(append);
  return order.map(key => byId.get(key) as T);
};

const mergeUniqueStrings = (primary: string[] = [], secondary: string[] = []): string[] =>
  Array.from(new Set([...primary, ...secondary].filter(Boolean)));

const pickNonEmptyString = (
  preferred: string | undefined,
  fallback: string | undefined
): string | undefined => (preferred?.trim() ? preferred : fallback?.trim() ? fallback : preferred);

/**
 * Preserves the relocated patient in its destination bed while rescuing any non-empty clinical
 * diagnosis, handoff notes, devices, or structured clinical events recorded concurrently on the
 * source bed before the move completed.
 */
export const mergeRelocatedPatientWithSourceEdits = (
  sourceReference: PatientData | undefined,
  relocatedTarget: PatientData
): PatientData => {
  if (!sourceReference || !isSameRelocatedPatient(sourceReference, relocatedTarget)) {
    return { ...relocatedTarget };
  }

  const merged: PatientData = {
    ...relocatedTarget,
    pathology: pickNonEmptyString(relocatedTarget.pathology, sourceReference.pathology) ?? '',
    cie10Code: pickNonEmptyString(relocatedTarget.cie10Code, sourceReference.cie10Code),
    cie10Description: pickNonEmptyString(
      relocatedTarget.cie10Description,
      sourceReference.cie10Description
    ),
    diagnosisComments: pickNonEmptyString(
      relocatedTarget.diagnosisComments,
      sourceReference.diagnosisComments
    ),
    handoffNote: pickNonEmptyString(relocatedTarget.handoffNote, sourceReference.handoffNote),
    handoffNoteDayShift: pickNonEmptyString(
      relocatedTarget.handoffNoteDayShift,
      sourceReference.handoffNoteDayShift
    ),
    handoffNoteNightShift: pickNonEmptyString(
      relocatedTarget.handoffNoteNightShift,
      sourceReference.handoffNoteNightShift
    ),
    medicalHandoffNote: pickNonEmptyString(
      relocatedTarget.medicalHandoffNote,
      sourceReference.medicalHandoffNote
    ),
    devices: mergeUniqueStrings(relocatedTarget.devices || [], sourceReference.devices || []),
    clinicalEvents: mergeById(
      relocatedTarget.clinicalEvents || [],
      sourceReference.clinicalEvents || []
    ),
    medicalHandoffEntries: mergeById(
      relocatedTarget.medicalHandoffEntries || [],
      sourceReference.medicalHandoffEntries || []
    ),
    deviceInstanceHistory: mergeById(
      relocatedTarget.deviceInstanceHistory || [],
      sourceReference.deviceInstanceHistory || []
    ),
  };

  const validTargetCrib = normalizeClinicalCribObject(relocatedTarget.clinicalCrib);
  const validSourceCrib = normalizeClinicalCribObject(sourceReference.clinicalCrib);
  if (validTargetCrib && validSourceCrib && isSameRelocatedPatient(validSourceCrib, validTargetCrib)) {
    merged.clinicalCrib = mergeRelocatedPatientWithSourceEdits(validSourceCrib, validTargetCrib);
  } else {
    merged.clinicalCrib = validTargetCrib;
  }

  return merged;
};

const hasTargetBedOccupancyConflict = (
  existingTarget: PatientData | undefined,
  incomingPatient: PatientData
): boolean => {
  if (!existingTarget) {
    return false;
  }
  if (existingTarget.isBlocked && !incomingPatient.isBlocked) {
    return true;
  }
  return (
    hasActiveBedIdentity(existingTarget) && !isSameRelocatedPatient(existingTarget, incomingPatient)
  );
};

export const resolveBedRelocationsForWholeBedsMerge = (
  remoteBeds: Record<string, PatientData>,
  localBeds: Record<string, PatientData>,
  preferLocal: boolean,
  traceContext?: ConflictResolutionTraceContext
): { resolvedBeds: Record<string, PatientData>; handledBedIds: Set<string> } => {
  const resolvedBeds: Record<string, PatientData> = {};
  const handledBedIds = new Set<string>();

  if (preferLocal) {
    const localRelocations = findBedRelocations(remoteBeds, localBeds);
    for (const { sourceBedId, targetBedId } of localRelocations) {
      const localTarget = localBeds[targetBedId];
      const remoteTarget = remoteBeds[targetBedId];
      const remoteSource = remoteBeds[sourceBedId];
      const localSource = localBeds[sourceBedId];
      if (!localTarget) {
        continue;
      }

      if (hasTargetBedOccupancyConflict(remoteTarget, localTarget)) {
        resolvedBeds[sourceBedId] = remoteSource;
        resolvedBeds[targetBedId] = remoteTarget;
        handledBedIds.add(sourceBedId);
        handledBedIds.add(targetBedId);
        traceContext?.add({
          path: `beds.${targetBedId}`,
          strategy: 'copy_remote_value',
          winner: 'remote',
          reason: 'bed_relocation_target_occupied_preserve_both_patients',
        });
        continue;
      }

      resolvedBeds[targetBedId] = mergeRelocatedPatientWithSourceEdits(remoteSource, localTarget);
      resolvedBeds[sourceBedId] = localSource;
      handledBedIds.add(sourceBedId);
      handledBedIds.add(targetBedId);
      traceContext?.add({
        path: `beds.${targetBedId}`,
        strategy: 'copy_local_value',
        winner: 'local',
        reason: 'bed_relocation_local_target_preserved',
      });
      traceContext?.add({
        path: `beds.${sourceBedId}`,
        strategy: 'copy_local_value',
        winner: 'local',
        reason: 'bed_relocation_local_source_cleared',
      });
    }
    return { resolvedBeds, handledBedIds };
  }

  const remoteRelocations = findBedRelocations(localBeds, remoteBeds);
  for (const { sourceBedId, targetBedId } of remoteRelocations) {
    const remoteTarget = remoteBeds[targetBedId];
    const remoteSource = remoteBeds[sourceBedId];
    const localSource = localBeds[sourceBedId];
    const localTarget = localBeds[targetBedId];
    if (!remoteTarget) {
      continue;
    }

    if (hasTargetBedOccupancyConflict(localTarget, remoteTarget)) {
      continue;
    }

    resolvedBeds[targetBedId] = mergeRelocatedPatientWithSourceEdits(localSource, remoteTarget);
    resolvedBeds[sourceBedId] = remoteSource;
    handledBedIds.add(sourceBedId);
    handledBedIds.add(targetBedId);
    traceContext?.add({
      path: `beds.${targetBedId}`,
      strategy: 'copy_remote_value',
      winner: 'remote',
      reason: 'bed_relocation_remote_target_preserved',
    });
    traceContext?.add({
      path: `beds.${sourceBedId}`,
      strategy: 'copy_remote_value',
      winner: 'remote',
      reason: 'bed_relocation_remote_source_cleared',
    });
  }

  return { resolvedBeds, handledBedIds };
};

export const resolveBedRelocationsInChangedPaths = (
  remote: DailyRecord,
  local: DailyRecord,
  changedPaths: string[],
  traceContext: ConflictResolutionTraceContext
): { patches: Record<string, PatientData>; handledBedIds: Set<string> } => {
  const wholeBedIds = new Set<string>();
  for (const path of changedPaths) {
    const [root, second, third] = path.split('.');
    if (root === 'beds' && second && !third) {
      wholeBedIds.add(second);
    }
  }

  const patches: Record<string, PatientData> = {};
  const handledBedIds = new Set<string>();
  if (wholeBedIds.size < 2) {
    return { patches, handledBedIds };
  }

  const relocations = findBedRelocations(remote.beds, local.beds, wholeBedIds);
  for (const { sourceBedId, targetBedId } of relocations) {
    const localTarget = local.beds[targetBedId];
    const localSource = local.beds[sourceBedId];
    const remoteTarget = remote.beds[targetBedId];
    const remoteSource = remote.beds[sourceBedId];
    if (!localTarget) {
      continue;
    }

    if (hasTargetBedOccupancyConflict(remoteTarget, localTarget)) {
      patches[`beds.${sourceBedId}`] = remoteSource;
      patches[`beds.${targetBedId}`] = remoteTarget;
      handledBedIds.add(sourceBedId);
      handledBedIds.add(targetBedId);
      traceContext.add({
        path: `beds.${targetBedId}`,
        strategy: 'copy_remote_value',
        winner: 'remote',
        reason: 'bed_relocation_target_occupied_preserve_both_patients',
      });
      continue;
    }

    patches[`beds.${targetBedId}`] = mergeRelocatedPatientWithSourceEdits(
      remoteSource,
      localTarget
    );
    patches[`beds.${sourceBedId}`] = localSource;
    handledBedIds.add(sourceBedId);
    handledBedIds.add(targetBedId);
    traceContext.add({
      path: `beds.${targetBedId}`,
      strategy: 'copy_local_value',
      winner: 'local',
      reason: 'bed_relocation_local_target_preserved',
    });
    traceContext.add({
      path: `beds.${sourceBedId}`,
      strategy: 'copy_local_value',
      winner: 'local',
      reason: 'bed_relocation_local_source_cleared',
    });
  }

  return { patches, handledBedIds };
};
