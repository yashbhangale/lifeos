/**
 * The app's health-metric vocabulary: names, units, display order, formatting,
 * and the alias table that normalises whatever a spreadsheet or a webhook
 * happens to call things.
 *
 * Deliberately has no `server-only` marker and no database or Google import.
 * The manual log form (a client component), the Sheets parser and the server
 * actions all need the same seven metrics, and a shared leaf module is the only
 * way they can agree on one definition without an import cycle.
 */

export type MetricField = {
  metric: string;
  label: string;
  unit: string;
  /** `step` for a number input — sleep, weight and distance need decimals. */
  step: string;
  placeholder: string;
};

/**
 * Every metric the dashboard understands, in the order it renders them. Steps
 * and heart rate lead, as in the spec.
 *
 * This list is the authority: anything outside it is dropped on import rather
 * than stored as a row nothing would ever draw.
 */
export const METRIC_FIELDS: readonly MetricField[] = [
  { metric: "steps", label: "Steps", unit: "count", step: "1", placeholder: "8421" },
  { metric: "heart_rate", label: "Heart Rate", unit: "bpm", step: "1", placeholder: "68" },
  { metric: "distance", label: "Distance", unit: "km", step: "0.01", placeholder: "6.2" },
  { metric: "active_minutes", label: "Activity", unit: "min", step: "1", placeholder: "41" },
  { metric: "calories", label: "Calories", unit: "kcal", step: "1", placeholder: "2100" },
  { metric: "sleep", label: "Sleep", unit: "h", step: "0.1", placeholder: "7.2" },
  { metric: "weight", label: "Weight", unit: "kg", step: "0.1", placeholder: "71.8" },
];

const ORDER = METRIC_FIELDS.map((f) => f.metric);

const LABELS: Record<string, string> = Object.fromEntries(
  METRIC_FIELDS.map((f) => [f.metric, f.label]),
);

/** Canonical unit per metric, used when a source doesn't supply one. */
export const METRIC_UNITS: Record<string, string> = Object.fromEntries(
  METRIC_FIELDS.map((f) => [f.metric, f.unit]),
);

/**
 * Spellings we accept and fold into a canonical name. Mirrored in
 * `scripts/apps-script/Code.gs`, so the sheet never holds a name this can't
 * read back.
 */
const METRIC_ALIASES: Record<string, string> = {
  steps: "steps",
  step: "steps",
  stepcount: "steps",
  heartrate: "heart_rate",
  hr: "heart_rate",
  bpm: "heart_rate",
  distance: "distance",
  distancekm: "distance",
  activeminutes: "active_minutes",
  activity: "active_minutes",
  calories: "calories",
  sleep: "sleep",
  sleephours: "sleep",
  weight: "weight",
};

/** Lowercase, strip spaces/underscores/hyphens. Also used on sheet headers. */
export const normalizeKey = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, "");

/** Folds any accepted spelling to a canonical metric name, or null. */
export function canonicalMetric(raw: string): string | null {
  const key = normalizeKey(raw);
  return METRIC_ALIASES[key] ?? METRIC_ALIASES[key.replace(/s$/, "")] ?? null;
}

/** Sort key for a metric name. Unknown metrics sort last, never first. */
export function rank(metric: string): number {
  const i = ORDER.indexOf(metric);
  return i < 0 ? ORDER.length : i;
}

export function labelFor(metric: string): string {
  return LABELS[metric] ?? metric.replace(/_/g, " ");
}

export function formatMetric(metric: string, value: number): string {
  if (metric === "steps" || metric === "calories") return Math.round(value).toLocaleString("en-GB");
  if (metric === "heart_rate" || metric === "active_minutes") return String(Math.round(value));
  return value.toFixed(1);
}
