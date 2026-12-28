import { reportingDay } from "./dates";

export type RevenueDays = 7 | 30 | 90 | 365;
export type RevenueMetric = "amount_minor" | "payments";
type Totals = Record<RevenueMetric, number>;
type Breakdown = Totals & { label: string };
export type RevenuePoint = Totals & { from: string; through: string };
export type RevenueModel = RevenuePoint & {
  generated_at: string;
  days: RevenueDays;
  previous_minor: number;
  points: RevenuePoint[];
  methods: Breakdown[];
  plans: Breakdown[];
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function timestamp(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    return false;
  // Date.parse can silently normalize February 30 into March.
  const date = value.slice(0, 10);
  return new Date(date).toISOString().slice(0, 10) === date;
}

function empty(label: string): Breakdown {
  return { label, amount_minor: 0, payments: 0 };
}

const byAmount = (a: Breakdown, b: Breakdown) => b.amount_minor - a.amount_minor;

/** Validate the entire response before exposing amounts. A failed or partial report
 * must never look like a period with no revenue. */
export function revenueModel(data: unknown, days: RevenueDays): RevenueModel {
  const invalid = new Error("The revenue report was incomplete.");
  if (
    !record(data) ||
    ![7, 30, 90, 365].includes(days) ||
    data.days !== days ||
    data.currency !== "AFN" ||
    !timestamp(data.generated_at) ||
    data.through !== reportingDay(data.generated_at) ||
    !count(data.previous_minor) ||
    !Array.isArray(data.records)
  )
    throw invalid;

  const methods = new Map([
    ["hesabpay", empty("HesabPay checkout")],
    ["hesabpay_transfer", empty("HesabPay transfer")],
    ["atoma_pay", empty("Atoma Pay")],
    ["me2u", empty("Me2U")],
    ["cash", empty("Cash")],
    ["bank_transfer", empty("Bank transfer")],
    ["other", empty("Other")],
  ]);
  const plans = new Map([
    ["web_pro_monthly", empty("Monthly")],
    ["web_pro_yearly", empty("Yearly")],
  ]);
  const points: RevenuePoint[] = [];
  const byDay = new Map<string, RevenuePoint>();
  // Kabul calendar labels are already localized. Step over date-only strings in
  // UTC so the browser's timezone and daylight saving cannot skip or repeat days.
  const end = Date.parse(data.through);
  for (let remaining = days; remaining > 0; remaining--) {
    const day = new Date(end - (remaining - 1) * 86_400_000).toISOString().slice(0, 10);
    // Count weeks back from the reporting day, leaving a short first week.
    const start = days === 90 ? remaining % 7 === 0 : days === 365 ? day.endsWith("-01") : true;
    if (!points.length || start)
      points.push({ from: day, through: day, amount_minor: 0, payments: 0 });
    const point = points[points.length - 1];
    point.through = day;
    byDay.set(day, point);
  }
  if (data.from !== points[0].from) throw invalid;

  const seen = new Set<string>();
  let amount_minor = 0;
  let payments = 0;
  for (const row of data.records) {
    if (
      !record(row) ||
      typeof row.day !== "string" ||
      typeof row.method !== "string" ||
      typeof row.plan_id !== "string" ||
      !count(row.payments) ||
      !row.payments ||
      !count(row.amount_minor) ||
      row.amount_minor < row.payments
    )
      throw invalid;
    const point = byDay.get(row.day);
    const method = methods.get(row.method);
    const plan = plans.get(row.plan_id);
    const key = [row.day, row.method, row.plan_id].join("/");
    if (!point || !method || !plan || seen.has(key)) throw invalid;
    seen.add(key);
    amount_minor += row.amount_minor;
    payments += row.payments;
    if (!Number.isSafeInteger(amount_minor)) throw invalid;
    for (const totals of [point, method, plan]) {
      totals.amount_minor += row.amount_minor;
      totals.payments += row.payments;
    }
  }
  return {
    generated_at: data.generated_at,
    from: data.from,
    through: data.through,
    days,
    amount_minor,
    payments,
    previous_minor: data.previous_minor,
    points,
    methods: [...methods.values()].sort(byAmount),
    plans: [...plans.values()].sort(byAmount),
  };
}
