import type { PatientRowStateContract } from '@/features/census/components/patient-row/patientRowContracts';
import { hasMeaningfulPatientIdentity } from '@/features/census/controllers/patientIdentityController';
import { hasValidClinicalCrib } from '@/shared/census/clinicalCribPolicy';

export interface PatientRowDerivedState {
  isCunaMode: boolean;
  hasCompanion: boolean;
  hasClinicalCrib: boolean;
  isBlocked: boolean;
  isEmpty: boolean;
}

export const derivePatientRowState = (
  data: PatientRowStateContract | null | undefined
): PatientRowDerivedState => ({
  isCunaMode: data?.bedMode === 'Cuna',
  hasCompanion: data?.hasCompanionCrib || false,
  hasClinicalCrib: !!(
    data?.clinicalCrib &&
    hasValidClinicalCrib(data.clinicalCrib) &&
    data.clinicalCrib.bedMode
  ),
  isBlocked: data?.isBlocked || false,
  isEmpty: !hasMeaningfulPatientIdentity(data),
});
