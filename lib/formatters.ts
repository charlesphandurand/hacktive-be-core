/**
 * Shared Asia/Jakarta (WIB) date/month helpers and deterministic display number formatters
 * for mandates (`MDT-YYYYMMDD-0001`) and transaction receipts (`PLN-POST-YYYYMMDD-0042`).
 */

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** Returns WIB (Asia/Jakarta) year, month (01-12), and day (01-31) parts for a given Date. */
export function getWibDateParts(value: Date | string): {
  year: string;
  month: string;
  day: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(toDate(value));

  return {
    year: parts.find((p) => p.type === 'year')!.value,
    month: parts.find((p) => p.type === 'month')!.value,
    day: parts.find((p) => p.type === 'day')!.value,
  };
}

/** Formats a Date as `YYYYMMDD` in Asia/Jakarta (WIB). */
export function formatWibDateCompact(value: Date | string): string {
  const { year, month, day } = getWibDateParts(value);
  return `${year}${month}${day}`;
}

/** Formats a Date as `YYYY-MM` in Asia/Jakarta (WIB). */
export function formatWibYearMonth(value: Date | string): string {
  const { year, month } = getWibDateParts(value);
  return `${year}-${month}`;
}

/** Returns the current `YYYY-MM` in Asia/Jakarta (WIB). */
export function getCurrentWibYearMonth(now: Date = new Date()): string {
  return formatWibYearMonth(now);
}

/** Shifts a `YYYY-MM` string by `deltaMonths` (positive or negative). */
export function shiftYearMonth(yearMonth: string, deltaMonths: number): string {
  const [yearStr, monthStr] = yearMonth.split('-');
  const d = new Date(Date.UTC(Number(yearStr), Number(monthStr) - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Returns `month - 1` as `YYYY-MM`. */
export function getPreviousYearMonth(yearMonth: string): string {
  return shiftYearMonth(yearMonth, -1);
}

/** Returns exact UTC bounds `[startUtc, endExclusiveUtc)` for a `YYYY-MM` month in WIB (+07:00). */
export function getWibMonthBounds(yearMonth: string): { startUtc: Date; endExclusiveUtc: Date } {
  const nextMonth = shiftYearMonth(yearMonth, 1);
  return {
    startUtc: new Date(`${yearMonth}-01T00:00:00.000+07:00`),
    endExclusiveUtc: new Date(`${nextMonth}-01T00:00:00.000+07:00`),
  };
}

/** Formats deterministic mandate display number: `MDT-{YYYYMMDD WIB}-{mandateId min 4 digits}`. */
export function formatMandateNumber(mandateId: number, createdAt: Date | string): string {
  const datePart = formatWibDateCompact(createdAt);
  const idPart = String(mandateId).padStart(4, '0');
  return `MDT-${datePart}-${idPart}`;
}

/** Formats deterministic transaction receipt reference number: `{BILLER-CODE}-{YYYYMMDD WIB}-{txId min 4 digits}`. */
export function formatReferenceNumber(
  billerCode: string,
  transactionId: number,
  executedAt: Date | string
): string {
  const codePart = billerCode.replace(/_/g, '-');
  const datePart = formatWibDateCompact(executedAt);
  const idPart = String(transactionId).padStart(4, '0');
  return `${codePart}-${datePart}-${idPart}`;
}
