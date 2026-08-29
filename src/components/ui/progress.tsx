import { cn } from "@/lib/utils";

export function Progress({
  value,
  className,
  tone = "default",
}: {
  value: number;
  className?: string;
  tone?: "default" | "success" | "warning";
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  const fill = {
    default: "bg-foreground",
    success: "bg-success",
    warning: "bg-warning",
  }[tone];

  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-secondary", className)}
    >
      <div className={cn("h-full rounded-full transition-[width]", fill)} style={{ width: `${clamped}%` }} />
    </div>
  );
}
