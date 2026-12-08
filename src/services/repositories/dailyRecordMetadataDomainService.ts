import type { DailyRecordMetadataState } from '@/types/domain/dailyRecordSlices';

export const createRecordDateTimestamp = (date: string): number =>
  new Date(`${date}T00:00:00`).getTime();

export const ensureDailyRecordDateTimestamp = (record: DailyRecordMetadataState): void => {
  if (!record.date) {
    return;
  }

  const canonicalTimestamp = createRecordDateTimestamp(record.date);
  if (record.dateTimestamp !== canonicalTimestamp) {
    record.dateTimestamp = canonicalTimestamp;
  }
};

export const touchDailyRecordLastUpdated = (record: DailyRecordMetadataState): void => {
  const previousMs = record.lastUpdated ? new Date(record.lastUpdated).getTime() : Number.NaN;
  const nowMs = Date.now();
  const nextMs = Number.isFinite(previousMs) ? Math.max(nowMs, previousMs + 1) : nowMs;
  record.lastUpdated = new Date(nextMs).toISOString();
};
