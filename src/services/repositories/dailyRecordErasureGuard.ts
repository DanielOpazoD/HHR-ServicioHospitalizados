import type { DailyRecord } from '@/types/domain/dailyRecord';
import type { PatientData } from '@/types/domain/patient';
import type { DischargeData, TransferData, CMAData } from '@/types/domain/movements';

type AnyMovement = DischargeData | TransferData | CMAData;

const LEGACY_EPISODE_PREFIX = 'legacy_ep_';

const trimmedName = (patient: PatientData | undefined): string =>
  String(patient?.patientName ?? '').trim();

const normalizeIdentity = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toLowerCase();

const normalizeRut = (value: unknown): string => normalizeIdentity(value).replace(/[^0-9k]/g, '');

const isSameActivePatient = (
  remotePatient: PatientData | undefined,
  localPatient: PatientData | undefined
): boolean => {
  const remoteName = trimmedName(remotePatient);
  const localName = trimmedName(localPatient);
  if (!remoteName || !localName) return false;

  const remoteEp = normalizeIdentity(remotePatient?.clinicalEpisodeId);
  const localEp = normalizeIdentity(localPatient?.clinicalEpisodeId);
  if (
    remoteEp &&
    localEp &&
    !remoteEp.startsWith(LEGACY_EPISODE_PREFIX) &&
    !localEp.startsWith(LEGACY_EPISODE_PREFIX)
  ) {
    return remoteEp === localEp;
  }

  const remoteRut = normalizeRut(remotePatient?.rut);
  const localRut = normalizeRut(localPatient?.rut);
  if (remoteRut && localRut) {
    return remoteRut === localRut;
  }

  return normalizeIdentity(remoteName) === normalizeIdentity(localName);
};

/**
 * Checks whether a patient missing from `sourceBedId` was relocated internally to another bed
 * that did not already hold that same patient in `remote`.
 */
const patientRelocatedToAnotherBed = (
  remoteBeds: Record<string, PatientData>,
  localBeds: Record<string, PatientData>,
  sourceBedId: string,
  remotePatient: PatientData | undefined,
  checkCrib: boolean
): boolean =>
  Object.entries(localBeds).some(([candidateBedId, candidateBed]) => {
    if (candidateBedId === sourceBedId || !candidateBed) return false;
    const candidateLocal = checkCrib ? candidateBed.clinicalCrib : candidateBed;
    if (!isSameActivePatient(remotePatient, candidateLocal)) return false;

    const remoteCandidateBed = remoteBeds[candidateBedId];
    const candidateRemote = checkCrib ? remoteCandidateBed?.clinicalCrib : remoteCandidateBed;
    return !isSameActivePatient(candidateRemote, candidateLocal);
  });

/**
 * A local movement only accounts for an emptied bed when it concerns the SAME patient AND the
 * SAME bed. Discharges/transfers carry the vacated bed in `bedId`; CMA carries it in
 * `originalBedId`. Matching on name alone would let a same-name movement on another bed — or a
 * different patient who reused the bed — mask a real erasure, so bed identity is required.
 */
export const movementAccountsForBed = (
  movements: AnyMovement[],
  bedId: string,
  patientName: string
): boolean =>
  movements.some(m => {
    if (m.patientName.trim() !== patientName) return false;
    if ('bedId' in m) return m.bedId === bedId;
    if ('originalBedId' in m) return m.originalBedId === bedId;
    return false;
  });

/**
 * Returns the beds where the cloud copy holds a patient the incoming record dropped without a
 * movement or internal bed relocation accounting for it. Checks both the main bed occupant and
 * the nested clinical-crib occupant ("cuna clínica").
 *
 * IMPORTANT: this is mirrored on the server in `functions/lib/dailyRecordErasureGuard.js`. Keep
 * the two in sync — `src/tests/functions/dailyRecordErasureGuardParity.test.ts` enforces it.
 * See `docs/SYNC_CONCURRENCY_MODEL.md`.
 */
export const findPatientErasures = (
  remote: DailyRecord,
  local: DailyRecord
): { bedId: string; remotePatientName: string }[] => {
  const allLocalMovements: AnyMovement[] = [
    ...(local.discharges || []),
    ...(local.transfers || []),
    ...(local.cma || []),
  ];

  const remoteBeds = remote.beds || {};
  const localBeds = local.beds || {};
  const erasures: { bedId: string; remotePatientName: string }[] = [];

  for (const [bedId, remoteBed] of Object.entries(remoteBeds)) {
    const localBed = localBeds[bedId];

    // 1. Main bed occupant. If the cloud has a patient the local copy dropped and neither a
    //    movement on THIS bed nor an internal relocation explains it, block the save.
    const remotePatientName = trimmedName(remoteBed);
    if (
      remotePatientName &&
      !trimmedName(localBed) &&
      !movementAccountsForBed(allLocalMovements, bedId, remotePatientName) &&
      !patientRelocatedToAnotherBed(remoteBeds, localBeds, bedId, remoteBed, false)
    ) {
      erasures.push({ bedId, remotePatientName });
    }

    // 2. Nested clinical-crib occupant ("cuna clínica" — e.g. a sick newborn whose record is
    //    attached to the bed independently of the main occupant). It can be erased on its own. A
    //    crib discharge records the host bed in `bedId`, so the same patient+bed check applies and
    //    a discharge of the main occupant (different name) cannot mask an erased crib baby.
    const remoteCribName = trimmedName(remoteBed?.clinicalCrib);
    if (
      remoteCribName &&
      !trimmedName(localBed?.clinicalCrib) &&
      !movementAccountsForBed(allLocalMovements, bedId, remoteCribName) &&
      !patientRelocatedToAnotherBed(remoteBeds, localBeds, bedId, remoteBed?.clinicalCrib, true)
    ) {
      erasures.push({ bedId: `${bedId} (cuna clínica)`, remotePatientName: remoteCribName });
    }
  }

  return erasures;
};
