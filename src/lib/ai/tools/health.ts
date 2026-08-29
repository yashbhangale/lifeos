import "server-only";
import { z } from "zod";
import { defineTool, revalidate, type Tool } from "@/lib/ai/tools/registry";
import { db } from "@/lib/db";
import { isoDate, noonOnDate } from "@/lib/date";
import { canonicalMetric, formatMetric, labelFor, METRIC_FIELDS, METRIC_UNITS } from "@/lib/metrics";

const METRIC_NAMES = METRIC_FIELDS.map((f) => f.metric);
const MANUAL_SOURCE = "manual";

const log = defineTool({
  spec: {
    name: "log_health",
    description:
      `Record a health reading by hand (source “manual”, which no sync overwrites). ` +
      `One metric per call. Known metrics: ${METRIC_NAMES.join(", ")}. ` +
      `Date defaults to today and can't be in the future.`,
    parameters: {
      type: "object",
      properties: {
        metric: { type: "string", enum: METRIC_NAMES, description: "Which metric to log." },
        value: { type: "number", description: "The reading — a plain non-negative number." },
        date: { type: "string", description: "Optional date YYYY-MM-DD; defaults to today." },
      },
      required: ["metric", "value"],
    },
  },
  schema: z.object({
    metric: z.string().trim().min(1),
    value: z.coerce
      .number()
      .nonnegative("A reading can't be negative.")
      .max(1_000_000, "That number looks wrong."),
    date: z.string().trim().optional(),
  }),
  async run(user, args) {
    const metric = canonicalMetric(args.metric);
    if (!metric) {
      return `“${args.metric}” isn't a metric I track. Known metrics: ${METRIC_NAMES.join(", ")}.`;
    }

    const tz = user.timezone;
    const today = isoDate(tz);
    const date = args.date || today;
    if (date > today) return "That date is in the future — pick today or earlier.";

    const recordedAt = noonOnDate(tz, date);
    if (!recordedAt) return "That date isn't valid — use YYYY-MM-DD.";

    const unit = METRIC_UNITS[metric] ?? "";

    await db.healthMetric.upsert({
      where: {
        userId_metric_recordedAt_source: {
          userId: user.id,
          metric,
          recordedAt,
          source: MANUAL_SOURCE,
        },
      },
      create: { userId: user.id, metric, value: args.value, unit, recordedAt, source: MANUAL_SOURCE },
      update: { value: args.value, unit },
    });

    revalidate("/health", "/");

    const when = date === today ? "today" : date;
    const reading = `${formatMetric(metric, args.value)}${unit && unit !== "count" ? ` ${unit}` : ""}`;
    return `Logged ${labelFor(metric)} ${reading} for ${when}.`;
  },
});

export const healthTools: Tool[] = [log];
