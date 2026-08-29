import { formatMetric } from "@/lib/health";

/**
 * Bar chart in plain divs — no charting library. Thirty bars don't justify a
 * dependency, and this renders on the server with zero client JS.
 *
 * Gaps are drawn differently from low days on purpose. A day with no reading and
 * a day with 400 steps mean completely different things, and a chart that drew
 * them the same way would be lying.
 */
export function MetricBars({
  metric,
  points,
  unit,
}: {
  metric: string;
  points: { date: string; value: number; missing?: boolean }[];
  unit: string;
}) {
  const max = Math.max(...points.map((p) => p.value), 1);

  return (
    <div className="flex h-28 items-end gap-px sm:gap-0.5">
      {points.map((p) => {
        if (p.missing) {
          return (
            <div
              key={p.date}
              className="h-1 flex-1 rounded-sm bg-border"
              title={`${p.date}: no reading`}
            />
          );
        }

        // Floor at 4% so a very low day still shows a visible stub.
        const height = Math.max(4, (p.value / max) * 100);
        return (
          <div
            key={p.date}
            className="flex-1 rounded-t-sm bg-primary/70 transition-colors hover:bg-primary"
            style={{ height: `${height}%` }}
            title={`${p.date}: ${formatMetric(metric, p.value)} ${unit}`}
          />
        );
      })}
    </div>
  );
}
