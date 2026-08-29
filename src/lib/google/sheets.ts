import "server-only";
import { googleFetch } from "@/lib/google/client";
import { canonicalMetric, normalizeKey, METRIC_UNITS } from "@/lib/metrics";

const BASE = "https://sheets.googleapis.com/v4";

/**
 * Reads a rectangular range and nothing more. Deliberately not a
 * spreadsheet-management layer.
 */
export async function readRange(
  userId: string,
  spreadsheetId: string,
  range: string,
): Promise<string[][]> {
  const res = await googleFetch<{ values?: string[][] }>(
    userId,
    `${BASE}/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/` +
      `${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE`,
  );
  return res.values ?? [];
}

export type ParsedMetric = {
  metric: string;
  value: number;
  unit: string;
  recordedAt: Date;
};

/**
 * Metric names, units and aliases live in `lib/metrics` — the log form needs the
 * same vocabulary and can't import a `server-only` module.
 */

/**
 * Sheets dates arrive either as an ISO-ish string or, with UNFORMATTED_VALUE, as
 * a Google Sheets serial number (days since 1899-12-30).
 */
function parseTimestamp(raw: string | number): Date | null {
  if (typeof raw === "number" || /^\d+(\.\d+)?$/.test(String(raw).trim())) {
    const serial = Number(raw);
    // Guard against a bare step count landing in the date column.
    if (serial > 20_000 && serial < 80_000) {
      return new Date(Math.round((serial - 25569) * 86_400_000));
    }
  }

  const parsed = new Date(String(raw).trim());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Accepts either sheet layout, decided by the header row:
 *
 *   Long:  timestamp | metric     | value | unit    (unit optional)
 *   Wide:  date      | steps      | heart_rate | distance | …
 *
 * Wide is what an Apps Script daily export usually produces, so both are worth
 * supporting — it saves you reshaping the sheet.
 */
export function parseHealthRows(rows: string[][]): ParsedMetric[] {
  if (rows.length < 2) return [];

  const header = rows[0].map((h) => normalizeKey(String(h ?? "")));
  const body = rows.slice(1);

  const metricCol = header.findIndex((h) => h === "metric" || h === "type" || h === "name");
  const valueCol = header.findIndex((h) => h === "value");
  const unitCol = header.findIndex((h) => h === "unit" || h === "units");
  const timeCol = header.findIndex(
    (h) => h === "timestamp" || h === "date" || h === "datetime" || h === "time" || h === "day",
  );

  const out: ParsedMetric[] = [];
  const tCol = timeCol >= 0 ? timeCol : 0;

  // ── Long format ──
  if (metricCol >= 0 && valueCol >= 0) {
    for (const row of body) {
      const metric = canonicalMetric(String(row[metricCol] ?? ""));
      const recordedAt = parseTimestamp(row[tCol] ?? "");
      const value = Number(row[valueCol]);

      if (!metric || !recordedAt || !Number.isFinite(value)) continue;

      const unit = unitCol >= 0 && row[unitCol] ? String(row[unitCol]).trim() : METRIC_UNITS[metric] ?? "";
      out.push({ metric, value, unit, recordedAt });
    }
    return out;
  }

  // ── Wide format: one column per metric ──
  const metricColumns = header
    .map((h, i) => ({ metric: canonicalMetric(h), index: i }))
    .filter((c): c is { metric: string; index: number } => c.metric !== null && c.index !== tCol);

  for (const row of body) {
    const recordedAt = parseTimestamp(row[tCol] ?? "");
    if (!recordedAt) continue;

    for (const { metric, index } of metricColumns) {
      const value = Number(row[index]);
      if (!Number.isFinite(value)) continue;
      out.push({ metric, value, unit: METRIC_UNITS[metric] ?? "", recordedAt });
    }
  }

  return out;
}
