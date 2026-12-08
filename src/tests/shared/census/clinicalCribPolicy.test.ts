import { describe, expect, it } from 'vitest';
import {
  hasValidClinicalCrib,
  normalizeClinicalCribObject,
} from '@/shared/census/clinicalCribPolicy';
import { PatientDataSchema } from '@/schemas/zodSchemas';
import { createEmptyPatient } from '@/services/factories/patientFactory';
import { normalizeDailyRecordInvariants } from '@/utils/recordInvariants';
import { resolveDailyRecordConflict } from '@/services/repositories/conflictResolutionMatrix';
import { buildMovePatientPatches } from '@/hooks/controllers/bedManagementPatchController';
import { DataFactory } from '@/tests/factories/DataFactory';
import type { PatientData } from '@/types/domain/patient';

describe('clinicalCribPolicy & phantom crib prevention', () => {
  it('rejects null, undefined, empty objects, and Zod-hydrated phantom bed stubs', () => {
    expect(hasValidClinicalCrib(undefined)).toBe(false);
    expect(hasValidClinicalCrib(null)).toBe(false);
    expect(hasValidClinicalCrib({})).toBe(false);
    expect(hasValidClinicalCrib(createEmptyPatient('R1'))).toBe(false);
    expect(normalizeClinicalCribObject({})).toBeUndefined();
    expect(normalizeClinicalCribObject(createEmptyPatient('R1'))).toBeUndefined();
  });

  it('preserves real clinical cribs and strips recursive nested clinicalCrib', () => {
    const validCrib = {
      ...createEmptyPatient('R1'),
      bedMode: 'Cuna' as const,
      patientName: 'RN de Madre',
      clinicalCrib: createEmptyPatient('R1'),
    };

    expect(hasValidClinicalCrib(validCrib)).toBe(true);
    const normalized = normalizeClinicalCribObject(validCrib);
    expect(normalized?.patientName).toBe('RN de Madre');
    expect(normalized?.clinicalCrib).toBeUndefined();
  });

  it('drops phantom clinicalCrib during PatientDataSchema parsing', () => {
    const parsedFromEmptyObj = PatientDataSchema.parse({
      bedId: 'R1',
      patientName: 'Paciente Uno',
      clinicalCrib: {},
    });
    expect(parsedFromEmptyObj.clinicalCrib).toBeUndefined();

    const parsedFromPhantomStub = PatientDataSchema.parse({
      bedId: 'R1',
      patientName: 'Paciente Uno',
      clinicalCrib: createEmptyPatient('R1'),
    });
    expect(parsedFromPhantomStub.clinicalCrib).toBeUndefined();
  });

  it('cleans phantom clinicalCrib during record invariant normalization instead of stamping bedId', () => {
    const record = DataFactory.createMockDailyRecord('2026-12-08', {
      beds: {
        ...DataFactory.createMockDailyRecord('2026-12-08').beds,
        R1: DataFactory.createMockPatient('R1', {
          patientName: 'Paciente Uno',
          clinicalCrib: {} as unknown as PatientData,
        }),
      },
    });

    const { record: normalized, patches } = normalizeDailyRecordInvariants(record);
    expect(normalized.beds.R1.clinicalCrib).toBeUndefined();
    expect(patches['beds.R1.clinicalCrib']).toBeNull();
    expect(patches['beds.R1.clinicalCrib.bedId']).toBeUndefined();
  });

  it('never generates a phantom {} clinicalCrib during whole-record merge when both sides are null/undefined', () => {
    const remote = DataFactory.createMockDailyRecord('2026-12-08', {
      lastUpdated: '2026-12-08T10:00:00.000Z',
      beds: {
        R1: {
          ...DataFactory.createMockPatient('R1', { patientName: 'Paciente Uno' }),
          clinicalCrib: null as unknown as PatientData,
        },
      },
    });
    const local = DataFactory.createMockDailyRecord('2026-12-08', {
      lastUpdated: '2026-12-08T10:05:00.000Z',
      beds: {
        R1: {
          ...DataFactory.createMockPatient('R1', { patientName: 'Paciente Uno' }),
          clinicalCrib: undefined,
        },
      },
    });

    const resolved = resolveDailyRecordConflict(remote, local, { changedPaths: ['*'] });
    expect(resolved.beds.R1.clinicalCrib).toBeUndefined();
  });

  it('does not resurrect a deleted clinicalCrib during changed-path or whole-bed conflict merge', () => {
    const existingCrib = DataFactory.createMockPatient('R1', {
      bedMode: 'Cuna',
      patientName: 'RN de Madre',
    });
    const remote = DataFactory.createMockDailyRecord('2026-12-08', {
      lastUpdated: '2026-12-08T10:05:00.000Z',
      beds: {
        R1: DataFactory.createMockPatient('R1', {
          patientName: 'Madre',
          clinicalCrib: existingCrib,
        }),
      },
    });
    const local = DataFactory.createMockDailyRecord('2026-12-08', {
      lastUpdated: '2026-12-08T10:06:00.000Z',
      beds: {
        R1: DataFactory.createMockPatient('R1', {
          patientName: 'Madre',
          clinicalCrib: undefined,
        }),
      },
    });

    const pathMerged = resolveDailyRecordConflict(remote, local, {
      changedPaths: ['beds.R1.clinicalCrib'],
    });
    expect(pathMerged.beds.R1.clinicalCrib).toBeUndefined();

    const bedMerged = resolveDailyRecordConflict(remote, local, {
      changedPaths: ['beds.R1'],
    });
    expect(bedMerged.beds.R1.clinicalCrib).toBeUndefined();
  });

  it('strips phantom clinicalCrib when moving a patient to another bed', () => {
    const record = DataFactory.createMockDailyRecord('2026-12-08', {
      beds: {
        ...DataFactory.createMockDailyRecord('2026-12-08').beds,
        R1: DataFactory.createMockPatient('R1', {
          patientName: 'Paciente Movido',
          clinicalCrib: createEmptyPatient('R1'),
        }),
        R2: DataFactory.createMockPatient('R2', { patientName: '' }),
      },
    });

    const patches = buildMovePatientPatches(record, 'R1', 'R2');
    const moved = patches?.['beds.R2'] as PatientData | undefined;
    expect(moved?.patientName).toBe('Paciente Movido');
    expect(moved?.clinicalCrib).toBeUndefined();
  });
});
