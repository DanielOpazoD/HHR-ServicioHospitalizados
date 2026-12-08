const hasText = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

const hasNonEmptyArray = (value: unknown): boolean => Array.isArray(value) && value.length > 0;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Determines whether a nested `clinicalCrib` payload represents a real clinical crib rather than
 * an empty object `{}` or a Zod-hydrated phantom bed stub (`bedMode: 'Cama'` with empty identity
 * and clinical fields).
 *
 * Real clinical cribs created from the UI always carry `bedMode === 'Cuna'`, and legacy/test
 * fixtures carry at least one populated patient identity or clinical field.
 */
export const hasValidClinicalCrib = (crib: unknown): boolean => {
  if (!isPlainRecord(crib)) {
    return false;
  }

  if (Object.keys(crib).length === 0) {
    return false;
  }

  if (crib.bedMode === 'Cuna') {
    return true;
  }

  return Boolean(
    hasText(crib.patientName) ||
      hasText(crib.firstName) ||
      hasText(crib.lastName) ||
      hasText(crib.secondLastName) ||
      hasText(crib.rut) ||
      hasText(crib.pathology) ||
      hasText(crib.admissionDate) ||
      hasText(crib.handoffNote) ||
      hasText(crib.handoffNoteDayShift) ||
      hasText(crib.handoffNoteNightShift) ||
      hasText(crib.medicalHandoffNote) ||
      hasNonEmptyArray(crib.devices) ||
      hasNonEmptyArray(crib.clinicalEvents) ||
      hasNonEmptyArray(crib.medicalHandoffEntries) ||
      Boolean(crib.cudyr)
  );
};

/**
 * Normalizes a raw or typed `clinicalCrib` value:
 * - Returns `undefined` for `null`, `undefined`, `{}` or phantom empty stubs.
 * - Strips any nested `clinicalCrib` property inside a crib (cribs cannot nest cribs).
 */
export const normalizeClinicalCribObject = <T>(crib: T | null | undefined): T | undefined => {
  if (!hasValidClinicalCrib(crib)) {
    return undefined;
  }

  const record = crib as Record<string, unknown>;
  if ('clinicalCrib' in record && record.clinicalCrib !== undefined) {
    const cleaned = { ...record };
    delete cleaned.clinicalCrib;
    return cleaned as T;
  }

  return crib as T;
};
