import React from 'react';
import clsx from 'clsx';
import {
  resolveAdmissionDateOptions,
  resolveAllowedAdmissionDates,
} from '@/shared/date/admissionDateOptions';
import { getNextDay, normalizeDateOnly } from '@/utils/clinicalDayUtils';
import { LocalDemographicsState } from './types';

export const CUSTOM_ADMISSION_DATE_OPTION = '__custom__';

interface DemographicsAdmissionDateFieldProps {
  localData: LocalDemographicsState;
  setLocalData: React.Dispatch<React.SetStateAction<LocalDemographicsState>>;
  recordDate: string;
  isMissingRequired: boolean;
  missingRequiredClass: string;
  canUseArbitraryAdmissionDate?: boolean;
}

export const DemographicsAdmissionDateField: React.FC<DemographicsAdmissionDateFieldProps> = ({
  localData,
  setLocalData,
  recordDate,
  isMissingRequired,
  missingRequiredClass,
  canUseArbitraryAdmissionDate = false,
}) => {
  const quickDates = React.useMemo(() => resolveAllowedAdmissionDates(recordDate), [recordDate]);
  const quickDateOptions = React.useMemo(
    () =>
      resolveAdmissionDateOptions(recordDate).filter(option => !option.isFallbackValue),
    [recordDate]
  );
  const maxAdmissionDate = React.useMemo(() => {
    const normalizedRecordDate = normalizeDateOnly(recordDate);
    return normalizedRecordDate ? getNextDay(normalizedRecordDate) : undefined;
  }, [recordDate]);

  const normalizedAdmissionDate = normalizeDateOnly(localData.admissionDate);
  const hasCustomDateValue = Boolean(
    normalizedAdmissionDate && !quickDates.includes(normalizedAdmissionDate)
  );
  const [isCustomMode, setIsCustomMode] = React.useState(hasCustomDateValue);

  React.useEffect(() => {
    if (hasCustomDateValue) {
      setIsCustomMode(true);
    }
  }, [hasCustomDateValue]);

  const baseInputClass = clsx(
    'w-full px-2.5 py-1.5 border rounded-lg text-[13px] text-slate-700 focus:bg-white focus:ring-2 outline-none shadow-sm transition-all',
    isMissingRequired
      ? missingRequiredClass
      : 'bg-slate-50 border-transparent focus:ring-blue-500/20 focus:border-blue-500'
  );

  const handleDirectDateChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextAdmissionDate = event.target.value;
    setLocalData(current => ({
      ...current,
      admissionDate: nextAdmissionDate,
    }));
  };

  const handleSelectChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const selectedValue = event.target.value;
    if (selectedValue === CUSTOM_ADMISSION_DATE_OPTION) {
      setIsCustomMode(true);
      setLocalData(current => {
        const currentNormalized = normalizeDateOnly(current.admissionDate);
        if (currentNormalized && !quickDates.includes(currentNormalized)) {
          return current;
        }
        return {
          ...current,
          admissionDate: '',
        };
      });
      return;
    }

    setIsCustomMode(false);
    setLocalData(current => ({
      ...current,
      admissionDate: selectedValue,
    }));
  };

  const selectValue = isCustomMode ? CUSTOM_ADMISSION_DATE_OPTION : localData.admissionDate;

  return (
    <div className="space-y-1">
      <label
        htmlFor="demographics-admission-date"
        className="block text-[9px] font-bold text-slate-500 uppercase tracking-wide ml-1"
      >
        Fecha de ingreso
      </label>

      {canUseArbitraryAdmissionDate ? (
        <input
          id="demographics-admission-date"
          type="date"
          max={maxAdmissionDate}
          aria-invalid={isMissingRequired || undefined}
          className={baseInputClass}
          value={localData.admissionDate}
          onChange={handleDirectDateChange}
        />
      ) : (
        <div className="space-y-1.5">
          <select
            id="demographics-admission-date"
            aria-invalid={isMissingRequired || undefined}
            className={baseInputClass}
            value={selectValue}
            onChange={handleSelectChange}
          >
            <option value="">-- Seleccionar --</option>
            {quickDateOptions.map(option => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
            <option value={CUSTOM_ADMISSION_DATE_OPTION}>Otra fecha (personalizada)...</option>
          </select>

          {isCustomMode && (
            <input
              id="demographics-admission-date-custom"
              type="date"
              aria-label="Fecha personalizada de ingreso"
              aria-invalid={isMissingRequired || undefined}
              max={maxAdmissionDate}
              className={clsx(
                'w-full px-2.5 py-1.5 border rounded-lg text-[13px] text-slate-700 focus:bg-white focus:ring-2 outline-none shadow-sm transition-all',
                isMissingRequired
                  ? missingRequiredClass
                  : 'bg-white border-blue-200 focus:ring-blue-500/20 focus:border-blue-500'
              )}
              value={localData.admissionDate}
              onChange={handleDirectDateChange}
            />
          )}
        </div>
      )}
    </div>
  );
};
