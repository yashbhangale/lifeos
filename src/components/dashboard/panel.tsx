import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * A dashboard panel.
 *
 * Every panel belongs to one area of life, and every area owns one hue. The hue
 * is spent on the icon, the hairline across the top, and that panel's own data
 * ink — never on a fill behind text. That restraint is what keeps six coloured
 * panels reading as one dashboard rather than a box of highlighters.
 */
const areas = {
  calendar: { ink: "text-area-calendar", rule: "var(--area-calendar)" },
  tasks: { ink: "text-area-tasks", rule: "var(--area-tasks)" },
  goals: { ink: "text-area-goals", rule: "var(--area-goals)" },
  health: { ink: "text-area-health", rule: "var(--area-health)" },
  journal: { ink: "text-area-journal", rule: "var(--area-journal)" },
  notes: { ink: "text-area-notes", rule: "var(--area-notes)" },
} as const;

export type PanelArea = keyof typeof areas;

/** Loose on purpose: any Lucide icon satisfies it, with nothing to import. */
type IconComponent = React.ComponentType<{
  className?: string;
  strokeWidth?: number;
  "aria-hidden"?: boolean;
}>;

export function Panel({
  title,
  area,
  icon: Icon,
  meta,
  href,
  hrefLabel = "Open",
  index = 0,
  className,
  children,
}: {
  title: string;
  area: PanelArea;
  icon: IconComponent;
  /** Small figure beside the title — a count, usually. */
  meta?: string | number | null;
  href?: string;
  hrefLabel?: string;
  /** Position in the page-load sequence. */
  index?: number;
  className?: string;
  children: React.ReactNode;
}) {
  const { ink, rule } = areas[area];

  return (
    <section
      style={{ "--i": index, "--rule": rule } as React.CSSProperties}
      className={cn(
        "rise relative flex flex-col overflow-hidden rounded-xl border border-border bg-card",
        "transition-colors hover:border-border/40",
        // The area's hue, one pixel of it, fading out at both ends.
        "before:absolute before:inset-x-0 before:top-0 before:h-px before:opacity-60",
        "before:bg-[linear-gradient(90deg,transparent,var(--rule),transparent)]",
        className,
      )}
    >
      <header className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
        <Icon className={cn("size-3.5 shrink-0", ink)} strokeWidth={2.2} aria-hidden />
        <h2 className="font-mono text-[0.6875rem] font-medium tracking-[0.14em] text-muted-foreground uppercase">
          {title}
        </h2>
        {meta !== null && meta !== undefined && meta !== "" && (
          <span className="tnum font-mono text-[0.6875rem] text-muted-foreground/60">{meta}</span>
        )}
        {href && (
          <Link
            href={href}
            className="ml-auto shrink-0 font-mono text-[0.6875rem] tracking-[0.08em] text-muted-foreground uppercase transition-colors hover:text-foreground"
          >
            {hrefLabel}
          </Link>
        )}
      </header>

      <div className="flex-1 px-4 pb-4">{children}</div>
    </section>
  );
}
