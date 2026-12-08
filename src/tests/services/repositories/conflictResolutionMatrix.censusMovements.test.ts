import { describe, expect, it } from 'vitest';
import { resolveDailyRecordConflict } from '@/services/repositories/conflictResolutionMatrix';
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

describe('conflictResolutionMatrix census movement policies', () => {
  it('preserves diagnosis when an explicit bed move merges over an empty remote target bed', () => {
    const remote = makeRecord('2026-07-01', '2026-07-01T13:00:00.000Z');
    remote.beds = {
      H2C1: {
        bedId: 'H2C1',
        patientName: 'Pierre-jean',
        rut: '25DF52626',
        admissionDate: '2026-06-29',
        pathology: 'Celulitis pie izquierdo',
        location: 'Sala Hospitalizados',
      } as unknown as DailyRecord['beds'][string],
      H2C2: {
        bedId: 'H2C2',
        patientName: '',
        rut: '',
        pathology: '',
        location: 'Sala Hospitalizados',
      } as unknown as DailyRecord['beds'][string],
    };

    const local = makeRecord('2026-07-01', '2026-07-01T13:05:00.000Z');
    local.beds = {
      H2C1: {
        bedId: 'H2C1',
        patientName: '',
        rut: '',
        pathology: '',
        location: 'Sala Hospitalizados',
      } as unknown as DailyRecord['beds'][string],
      H2C2: {
        bedId: 'H2C2',
        patientName: 'Pierre-jean',
        rut: '25DF52626',
        admissionDate: '2026-06-29',
        pathology: 'Celulitis pie izquierdo',
        location: 'Sala Hospitalizados',
      } as unknown as DailyRecord['beds'][string],
    };

    const resolved = resolveDailyRecordConflict(remote, local, {
      changedPaths: ['beds.H2C1', 'beds.H2C2'],
    });

    expect(resolved.beds.H2C2.patientName).toBe('Pierre-jean');
    expect(resolved.beds.H2C2.rut).toBe('25DF52626');
    expect(resolved.beds.H2C2.pathology).toBe('Celulitis pie izquierdo');
    expect(resolved.beds.H2C1.patientName).toBe('');
  });

  it('preserves an explicit bed move over an empty target bed with residual clinical defaults', () => {
    const remote = makeRecord('2026-07-01', '2026-07-01T13:00:00.000Z');
    remote.beds = {
      R5: {
        bedId: 'R5',
        patientName: 'Paciente Movimiento Local',
        rut: '55.555.555-5',
        admissionDate: '2026-06-30',
        pathology: 'Diagnostico a conservar',
        status: 'Estable',
        specialty: 'Med Interna',
        age: '40a',
      } as unknown as DailyRecord['beds'][string],
      R10: {
        bedId: 'R10',
        patientName: '',
        rut: '',
        admissionDate: '',
        pathology: '',
        status: 'Estable',
        specialty: 'Med Interna',
        age: '40a',
      } as unknown as DailyRecord['beds'][string],
    };

    const local = makeRecord('2026-07-01', '2026-07-01T13:05:00.000Z');
    local.beds = {
      R5: {
        ...remote.beds.R10,
        bedId: 'R5',
      },
      R10: {
        ...remote.beds.R5,
        bedId: 'R10',
      },
    };

    const resolved = resolveDailyRecordConflict(remote, local, {
      changedPaths: ['beds.R5', 'beds.R10'],
    });

    expect(resolved.beds.R10.patientName).toBe('Paciente Movimiento Local');
    expect(resolved.beds.R10.rut).toBe('55.555.555-5');
    expect(resolved.beds.R10.pathology).toBe('Diagnostico a conservar');
    expect(resolved.beds.R5.patientName).toBe('');
  });

  it('merges movement arrays by id (union with local override)', () => {
    const remote = makeRecord('2026-02-18', '2026-02-18T10:00:00.000Z');
    remote.transfers = [
      { id: 't1', bedId: 'R1', patientName: 'A' },
      { id: 't2', bedId: 'R2', patientName: 'B' },
    ] as unknown as DailyRecord['transfers'];

    const local = makeRecord('2026-02-18', '2026-02-18T10:01:00.000Z');
    local.transfers = [
      { id: 't2', bedId: 'R2', patientName: 'B (local)' },
      { id: 't3', bedId: 'R3', patientName: 'C' },
    ] as unknown as DailyRecord['transfers'];

    const resolved = resolveDailyRecordConflict(remote, local, {
      changedPaths: ['transfers'],
    });

    const ids = resolved.transfers.map(item => item.id);
    expect(ids).toEqual(['t1', 't2', 't3']);
    expect(resolved.transfers.find(item => item.id === 't2')?.patientName).toBe('B (local)');
  });

  it('preserves moved patient and diagnosis even when the empty remote target bed has ghost residual pathology/admissionDate', () => {
    const remote = makeRecord('2026-07-01', '2026-07-01T13:00:00.000Z');
    remote.beds = {
      R1: {
        bedId: 'R1',
        patientName: 'Paciente Trasladado',
        rut: '11.111.111-1',
        admissionDate: '2026-06-30',
        pathology: 'Neumonía adquirida',
        clinicalEpisodeId: 'ep-move-ghost',
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: '',
        rut: '',
        admissionDate: '2026-06-25',
        pathology: 'Diagnóstico fantasma antiguo',
      } as unknown as DailyRecord['beds'][string],
    };

    const local = makeRecord('2026-07-01', '2026-07-01T13:05:00.000Z');
    local.beds = {
      R1: {
        bedId: 'R1',
        patientName: '',
        rut: '',
        admissionDate: '',
        pathology: '',
        clinicalEpisodeId: undefined,
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: 'Paciente Trasladado',
        rut: '11.111.111-1',
        admissionDate: '2026-06-30',
        pathology: 'Neumonía adquirida',
        clinicalEpisodeId: 'ep-move-ghost',
      } as unknown as DailyRecord['beds'][string],
    };

    const resolved = resolveDailyRecordConflict(remote, local, {
      changedPaths: ['beds.R2', 'beds.R1'],
    });

    expect(resolved.beds.R2.patientName).toBe('Paciente Trasladado');
    expect(resolved.beds.R2.rut).toBe('11.111.111-1');
    expect(resolved.beds.R2.pathology).toBe('Neumonía adquirida');
    expect(resolved.beds.R1.patientName).toBe('');
  });

  it('never erases either patient when a local bed move collides with a concurrent remote admission in the target bed', () => {
    const remote = makeRecord('2026-07-01', '2026-07-01T13:00:00.000Z');
    remote.beds = {
      R1: {
        bedId: 'R1',
        patientName: 'Paciente A',
        rut: '11.111.111-1',
        pathology: 'Diagnóstico A',
        clinicalEpisodeId: 'ep-a',
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: 'Paciente B Remoto',
        rut: '22.222.222-2',
        pathology: 'Diagnóstico B',
        clinicalEpisodeId: 'ep-b',
      } as unknown as DailyRecord['beds'][string],
    };

    const local = makeRecord('2026-07-01', '2026-07-01T13:05:00.000Z');
    local.beds = {
      R1: {
        bedId: 'R1',
        patientName: '',
        rut: '',
        pathology: '',
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: 'Paciente A',
        rut: '11.111.111-1',
        pathology: 'Diagnóstico A',
        clinicalEpisodeId: 'ep-a',
      } as unknown as DailyRecord['beds'][string],
    };

    const resolved = resolveDailyRecordConflict(remote, local, {
      changedPaths: ['beds.R2', 'beds.R1'],
    });

    // Both patients must survive intact instead of erasing Paciente A from R1 and R2.
    expect(resolved.beds.R1.patientName).toBe('Paciente A');
    expect(resolved.beds.R2.patientName).toBe('Paciente B Remoto');
  });

  it('rescues concurrent remote diagnosis and clinical events from the source bed when merging a local bed move', () => {
    const remote = makeRecord('2026-07-01', '2026-07-01T13:00:00.000Z');
    remote.beds = {
      R1: {
        bedId: 'R1',
        patientName: 'Paciente A',
        rut: '11.111.111-1',
        pathology: 'Diagnóstico escrito en otro PC',
        handoffNoteDayShift: 'Nota remota del turno',
        clinicalEvents: [{ id: 'ev-remote', name: 'TAC tórax' }],
        clinicalEpisodeId: 'ep-a',
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: '',
        rut: '',
        pathology: '',
      } as unknown as DailyRecord['beds'][string],
    };

    const local = makeRecord('2026-07-01', '2026-07-01T13:05:00.000Z');
    local.beds = {
      R1: {
        bedId: 'R1',
        patientName: '',
        rut: '',
        pathology: '',
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: 'Paciente A',
        rut: '11.111.111-1',
        pathology: '',
        handoffNoteDayShift: '',
        clinicalEvents: [],
        clinicalEpisodeId: 'ep-a',
      } as unknown as DailyRecord['beds'][string],
    };

    const resolved = resolveDailyRecordConflict(remote, local, {
      changedPaths: ['beds.R2', 'beds.R1'],
    });

    expect(resolved.beds.R1.patientName).toBe('');
    expect(resolved.beds.R2.patientName).toBe('Paciente A');
    expect(resolved.beds.R2.pathology).toBe('Diagnóstico escrito en otro PC');
    expect(resolved.beds.R2.handoffNoteDayShift).toBe('Nota remota del turno');
    expect(resolved.beds.R2.clinicalEvents).toEqual([
      expect.objectContaining({ id: 'ev-remote' }),
    ]);
  });

  it('handles local bed relocation cleanly during whole-record conflict merge without duplicating the patient', () => {
    const remote = makeRecord('2026-07-01', '2026-07-01T13:00:00.000Z');
    remote.beds = {
      R1: {
        bedId: 'R1',
        patientName: 'Paciente A',
        rut: '11.111.111-1',
        pathology: 'Sepsis urinaria',
        clinicalEpisodeId: 'ep-a',
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: '',
        rut: '',
        pathology: '',
      } as unknown as DailyRecord['beds'][string],
    };

    const local = makeRecord('2026-07-01', '2026-07-01T13:05:00.000Z');
    local.beds = {
      R1: {
        bedId: 'R1',
        patientName: '',
        rut: '',
        pathology: '',
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: 'Paciente A',
        rut: '11.111.111-1',
        pathology: 'Sepsis urinaria',
        clinicalEpisodeId: 'ep-a',
      } as unknown as DailyRecord['beds'][string],
    };

    const resolved = resolveDailyRecordConflict(remote, local, { changedPaths: ['*'] });

    expect(resolved.beds.R1.patientName).toBe('');
    expect(resolved.beds.R2.patientName).toBe('Paciente A');
    expect(resolved.beds.R2.pathology).toBe('Sepsis urinaria');
  });

  it('does not leak stale local handoff notes onto a source bed emptied by a newer remote bed move', () => {
    const remote = makeRecord('2026-07-01', '2026-07-01T13:10:00.000Z');
    remote.beds = {
      R1: {
        bedId: 'R1',
        patientName: '',
        rut: '',
        pathology: '',
        handoffNoteDayShift: '',
        devices: [],
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: 'Paciente A',
        rut: '11.111.111-1',
        pathology: 'Sepsis urinaria',
        handoffNoteDayShift: '',
        devices: [],
        clinicalEpisodeId: 'ep-a',
      } as unknown as DailyRecord['beds'][string],
    };

    const local = makeRecord('2026-07-01', '2026-07-01T13:05:00.000Z');
    local.beds = {
      R1: {
        bedId: 'R1',
        patientName: 'Paciente A',
        rut: '11.111.111-1',
        pathology: 'Sepsis urinaria',
        handoffNoteDayShift: 'Nota escrita antes del traslado remoto',
        devices: ['VVP#1'],
        clinicalEpisodeId: 'ep-a',
      } as unknown as DailyRecord['beds'][string],
      R2: {
        bedId: 'R2',
        patientName: '',
        rut: '',
        pathology: '',
        handoffNoteDayShift: '',
        devices: [],
      } as unknown as DailyRecord['beds'][string],
    };

    const resolved = resolveDailyRecordConflict(remote, local, { changedPaths: ['*'] });

    expect(resolved.beds.R1.patientName).toBe('');
    expect(resolved.beds.R1.handoffNoteDayShift).toBe('');
    expect(resolved.beds.R1.devices).toEqual([]);
    expect(resolved.beds.R2.patientName).toBe('Paciente A');
    expect(resolved.beds.R2.handoffNoteDayShift).toBe('Nota escrita antes del traslado remoto');
    expect(resolved.beds.R2.devices).toEqual(['VVP#1']);
  });
});
