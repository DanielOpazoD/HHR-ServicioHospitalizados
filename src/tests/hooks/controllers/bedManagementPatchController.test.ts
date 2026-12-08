import { describe, expect, it } from 'vitest';
import {
  buildCopyPatientPatches,
  buildMovePatientPatches,
  buildUpdatePatientPatches,
} from '@/hooks/controllers/bedManagementPatchController';
import { DataFactory } from '@/tests/factories/DataFactory';
import { Specialty } from '@/types/domain/patientClassification';

describe('bedManagementPatchController', () => {
  it('persists a custom free-text specialty in the daily census bed patch', () => {
    const record = DataFactory.createMockDailyRecord('2026-05-11');
    record.beds.R1 = DataFactory.createMockPatient('R1', {
      devices: ['VVP#1'],
      deviceDetails: {
        'VVP#1': {
          installationDate: '2026-05-11',
          removalDate: undefined,
          note: 'Vía permeable',
        },
      },
      pathology: 'Neumonía mixta',
      specialty: Specialty.MEDICINA,
      secondarySpecialty: Specialty.CIRUGIA,
    });

    const patch = buildUpdatePatientPatches(record, 'R1', {
      specialty: 'ORL' as never,
      secondarySpecialty: undefined,
    });

    expect(patch).toMatchObject({
      'beds.R1.specialty': 'ORL',
      'beds.R1.secondarySpecialty': undefined,
    });
    expect(patch).not.toHaveProperty('beds.R1.devices');
    expect(patch).not.toHaveProperty('beds.R1.deviceDetails');
    expect(patch).not.toHaveProperty('beds.R1.pathology');
  });

  it('clears stale episode ownership when replacing the patient identity in an occupied bed', () => {
    const record = DataFactory.createMockDailyRecord('2026-05-14');
    record.beds.R1 = DataFactory.createMockPatient('R1', {
      patientName: 'Paciente Antiguo',
      rut: '11.111.111-1',
      admissionDate: '2026-05-14',
      firstSeenDate: '2026-05-13',
      clinicalEpisodeId: 'ep_old_patient',
      pathology: 'Diagnóstico previo',
      clinicalEvents: [{ id: 'event-old', text: 'Evento previo' } as never],
    });

    const patch = buildUpdatePatientPatches(record, 'R1', {
      patientName: 'Paciente Nuevo',
      rut: '22.222.222-2',
    });

    expect(patch).toMatchObject({
      'beds.R1.patientName': 'Paciente Nuevo',
      'beds.R1.rut': '22.222.222-2',
      'beds.R1.clinicalEpisodeId': undefined,
      'beds.R1.firstSeenDate': '2026-05-14',
      'beds.R1.pathology': '',
      'beds.R1.clinicalEvents': [],
    });
  });

  it('rejects self-move, empty source, occupied target, and blocked target bed moves', () => {
    const record = DataFactory.createMockDailyRecord('2026-05-14');
    record.beds.R1 = DataFactory.createMockPatient('R1', {
      patientName: 'Paciente Uno',
      rut: '11.111.111-1',
      pathology: 'Neumonía',
    });
    record.beds.R2 = DataFactory.createMockPatient('R2', {
      patientName: 'Paciente Dos',
      rut: '22.222.222-2',
    });
    record.beds.R3 = DataFactory.createMockPatient('R3', {
      patientName: '',
      rut: '',
      isBlocked: true,
    });
    record.beds.R4 = DataFactory.createMockPatient('R4', {
      patientName: '',
      rut: '',
      isBlocked: false,
    });

    expect(buildMovePatientPatches(record, 'R1', 'R1')).toBeNull();
    expect(buildMovePatientPatches(record, 'R1', 'R2')).toBeNull();
    expect(buildMovePatientPatches(record, 'R1', 'R3')).toBeNull();
    expect(buildMovePatientPatches(record, 'R4', 'R1')).toBeNull();
    expect(buildCopyPatientPatches(record, 'R1', 'R1')).toBeNull();
    expect(buildCopyPatientPatches(record, 'R1', 'R2')).toBeNull();
    expect(buildCopyPatientPatches(record, 'R1', 'R3')).toBeNull();
  });

  it('preserves diagnosis and updates clinicalCrib bedId/location when moving beds', () => {
    const record = DataFactory.createMockDailyRecord('2026-05-14');
    record.beds.R1 = DataFactory.createMockPatient('R1', {
      patientName: 'Madre Uno',
      rut: '11.111.111-1',
      pathology: 'Puerperio fisiológico',
      cie10Code: 'O80',
      location: 'UCI',
      clinicalCrib: DataFactory.createMockPatient('R1', {
        patientName: 'RN Uno',
        rut: '',
        bedId: 'R1',
        location: 'UCI',
        pathology: 'RN término',
      }),
    });
    record.beds.H1C1 = DataFactory.createMockPatient('H1C1', {
      patientName: '',
      rut: '',
      location: 'Sala 1',
    });

    const patch = buildMovePatientPatches(record, 'R1', 'H1C1');

    expect(patch).not.toBeNull();
    expect(patch?.['beds.H1C1']).toMatchObject({
      bedId: 'H1C1',
      location: 'Sala 1',
      patientName: 'Madre Uno',
      pathology: 'Puerperio fisiológico',
      cie10Code: 'O80',
      clinicalCrib: expect.objectContaining({
        bedId: 'H1C1',
        location: 'Sala 1',
        patientName: 'RN Uno',
        pathology: 'RN término',
      }),
    });
    expect(patch?.['beds.R1']).toMatchObject({
      bedId: 'R1',
      patientName: '',
      pathology: '',
      clinicalEpisodeId: undefined,
      cie10Code: undefined,
    });
  });
});
