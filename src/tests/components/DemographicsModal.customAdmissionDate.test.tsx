import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DemographicsModal } from '@/components/modals/DemographicsModal';
import type { DemographicSubset } from '@/components/modals/DemographicsModal';
import { DataFactory } from '@/tests/factories/DataFactory';

vi.mock('@/context/AuditContext', () => ({
  useAuditContext: () => ({
    logPatientView: vi.fn(),
  }),
}));

const createEmptyDemographics = (): DemographicSubset =>
  DataFactory.createMockPatient('R1', {
    patientName: ' ',
    firstName: '',
    lastName: '',
    secondLastName: '',
    rut: '',
    birthDate: '',
    insurance: undefined,
    origin: undefined,
    admissionOrigin: undefined,
    admissionOriginDetails: '',
    admissionDate: '',
    admissionTime: '',
    biologicalSex: 'Indeterminado',
  });

describe('DemographicsModal custom admission date option', () => {
  it('allows selecting a custom admission date option during standard patient entry', () => {
    const onSave = vi.fn();

    render(
      <DemographicsModal
        isOpen
        onClose={vi.fn()}
        data={createEmptyDemographics()}
        onSave={onSave}
        bedId="R1"
        recordDate="2026-05-01"
        requiresCompleteDemographics
      />
    );

    const saveButton = screen.getByRole('button', { name: /guardar cambios/i });
    const admissionDateSelect = screen.getByRole('combobox', { name: 'Fecha de ingreso' });

    expect(admissionDateSelect).toHaveTextContent('Otra fecha (personalizada)...');
    expect(screen.queryByLabelText('Fecha personalizada de ingreso')).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Nombre'), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByPlaceholderText('Apellido paterno'), {
      target: { value: 'Perez' },
    });
    fireEvent.change(screen.getByPlaceholderText('Apellido materno'), {
      target: { value: 'Soto' },
    });
    fireEvent.change(screen.getByPlaceholderText('12.345.678-9'), {
      target: { value: '11.111.111-1' },
    });
    fireEvent.change(document.querySelector('input[type="date"]') as HTMLInputElement, {
      target: { value: '1980-04-12' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Origen del ingreso' }), {
      target: { value: 'Urgencias' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Hora de ingreso' }), {
      target: { value: '10:15' },
    });
    fireEvent.click(screen.getAllByRole('radio')[1]);

    // Switch to custom admission date option.
    fireEvent.change(admissionDateSelect, { target: { value: '__custom__' } });
    const customDateInput = screen.getByLabelText('Fecha personalizada de ingreso');
    expect(customDateInput).toHaveAttribute('max', '2026-05-02');
    expect(saveButton).toBeDisabled();

    // Enter a custom past date.
    fireEvent.change(customDateInput, { target: { value: '2026-04-15' } });
    expect(saveButton).toBeEnabled();

    fireEvent.click(saveButton);

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        admissionDate: '2026-04-15',
        admissionTime: '10:15',
      })
    );
  });

  it('hides the custom date picker when switching back to a quick date and rejects future dates', () => {
    const onSave = vi.fn();

    render(
      <DemographicsModal
        isOpen
        onClose={vi.fn()}
        data={createEmptyDemographics()}
        onSave={onSave}
        bedId="R1"
        recordDate="2026-05-01"
      />
    );

    const admissionDateSelect = screen.getByRole('combobox', { name: 'Fecha de ingreso' });
    fireEvent.change(admissionDateSelect, { target: { value: '__custom__' } });
    const customDateInput = screen.getByLabelText('Fecha personalizada de ingreso');

    // Future date beyond recordDate + 1 must show an error and block onSave.
    fireEvent.change(customDateInput, { target: { value: '2026-05-10' } });
    fireEvent.click(screen.getByRole('button', { name: /guardar cambios/i }));
    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getByText('La fecha de ingreso no puede ser posterior al día siguiente del registro.')
    ).toBeInTheDocument();

    // Switching back to a quick suggested date closes the custom picker and saves cleanly.
    fireEvent.change(admissionDateSelect, { target: { value: '2026-05-01' } });
    expect(screen.queryByLabelText('Fecha personalizada de ingreso')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /guardar cambios/i }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        admissionDate: '2026-05-01',
      })
    );
  });

  it('opens directly in custom mode when editing a patient with an existing custom past date', () => {
    render(
      <DemographicsModal
        isOpen
        onClose={vi.fn()}
        data={{
          ...createEmptyDemographics(),
          patientName: 'Ana Perez Soto',
          admissionDate: '2026-04-10',
        }}
        onSave={vi.fn()}
        bedId="R1"
        recordDate="2026-05-01"
      />
    );

    expect(screen.getByRole('combobox', { name: 'Fecha de ingreso' })).toHaveValue('__custom__');
    expect(screen.getByLabelText('Fecha personalizada de ingreso')).toHaveValue('2026-04-10');
  });
});
