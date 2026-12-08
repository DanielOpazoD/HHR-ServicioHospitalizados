import { describe, expect, it } from 'vitest';
import { DataFactory } from '@/tests/factories/DataFactory';
import {
  buildAtomicBedMoveGuard,
  hasWholeBedPatch,
  normalizePartialPatchForFirestore,
} from '@/services/storage/firestore/firestorePartialPatchNormalizer';
import { ConcurrencyError } from '@/services/storage/firestore/firestoreWriteSupport';
import type { DailyRecordPatch } from '@/services/storage/storageDailyRecordContracts';

describe('firestorePartialPatchNormalizer', () => {
  it('preserves whole-bed maps and folds descendant FHIR/episode keys without prefix collisions', () => {
    const movedPatient = DataFactory.createMockPatient('R2', {
      patientName: 'Paciente Movido',
      rut: '11.111.111-1',
      pathology: 'Neumonía',
    });
    const clearedSource = DataFactory.createMockPatient('R1', {
      patientName: '',
      rut: '',
      pathology: '',
      clinicalEpisodeId: undefined,
    });

    const patch: DailyRecordPatch = {
      'beds.R2': movedPatient,
      'beds.R1': clearedSource,
      'beds.R2.fhir_resource': { resourceType: 'Patient', id: 'fhir-r2' },
      'beds.R2.clinicalEpisodeId': 'ep-r2-canonical',
      dateTimestamp: 1746057600000,
    };

    expect(hasWholeBedPatch(patch)).toBe(true);

    const normalized = normalizePartialPatchForFirestore(patch);

    expect(normalized).toHaveProperty('beds.R2');
    expect(normalized).toHaveProperty('beds.R1');
    expect(normalized).toHaveProperty('dateTimestamp', 1746057600000);
    // Must NOT explode whole-bed writes into sub-field dot-paths or leave overlapping prefixes.
    expect(normalized).not.toHaveProperty('beds.R2.patientName');
    expect(normalized).not.toHaveProperty('beds.R2.fhir_resource');
    expect(normalized).not.toHaveProperty('beds.R2.clinicalEpisodeId');
    expect(normalized).not.toHaveProperty('beds.R1.patientName');
    expect(normalized['beds.R2']).toMatchObject({
      bedId: 'R2',
      patientName: 'Paciente Movido',
      pathology: 'Neumonía',
      clinicalEpisodeId: 'ep-r2-canonical',
      fhir_resource: { resourceType: 'Patient', id: 'fhir-r2' },
    });
  });

  it('aborts an atomic bed move if the remote target bed is occupied by another patient or blocked', () => {
    const movedPatient = DataFactory.createMockPatient('R2', {
      patientName: 'Paciente A',
      rut: '11.111.111-1',
      clinicalEpisodeId: 'ep-a',
    });
    const clearedSource = DataFactory.createMockPatient('R1', {
      patientName: '',
      rut: '',
      clinicalEpisodeId: undefined,
    });

    const guard = buildAtomicBedMoveGuard({
      'beds.R2': movedPatient,
      'beds.R1': clearedSource,
    });

    expect(guard).toBeDefined();

    // Target occupied by a different patient -> throws ConcurrencyError.
    expect(() =>
      guard!({
        beds: {
          R2: DataFactory.createMockPatient('R2', {
            patientName: 'Paciente B',
            rut: '22.222.222-2',
            clinicalEpisodeId: 'ep-b',
          }),
        },
      })
    ).toThrow(ConcurrencyError);

    // Target blocked -> throws ConcurrencyError.
    expect(() =>
      guard!({
        beds: {
          R2: DataFactory.createMockPatient('R2', {
            patientName: '',
            rut: '',
            isBlocked: true,
          }),
        },
      })
    ).toThrow(ConcurrencyError);

    // Target empty (even with residual ghost pathology) -> allowed.
    expect(() =>
      guard!({
        beds: {
          R2: DataFactory.createMockPatient('R2', {
            patientName: '',
            rut: '',
            pathology: 'Residuo fantasma',
            isBlocked: false,
          }),
        },
      })
    ).not.toThrow();
  });
});
