// A transaction is a business day. No UTC conversion when a phone changes zone.
export function transactionDay(ms: number): string {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

export function transactionTime(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date, 12).getTime();
}
