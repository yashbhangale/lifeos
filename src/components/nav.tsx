"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bot,
  CheckSquare,
  Home,
  NotebookPen,
  Settings,
  StickyNote,
  Target,
  Activity,
} from "lucide-react";
import { cn } from "@/lib/utils";

const items = [
  { href: "/", label: "Home", icon: Home },
  { href: "/tasks", label: "Tasks", icon: CheckSquare },
  { href: "/goals", label: "Goals", icon: Target },
  { href: "/journal", label: "Journal", icon: NotebookPen },
  { href: "/notes", label: "Notes", icon: StickyNote },
  { href: "/health", label: "Health", icon: Activity },
  { href: "/ai", label: "AI", icon: Bot },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

/**
 * `/calendar` has no tab of its own — the bottom bar is full and the calendar is
 * reached from Home's card — so Home stays lit while you're there, rather than
 * leaving no tab highlighted at all.
 */
const HOME_ALIASES = ["/calendar"];

function useIsActive() {
  const pathname = usePathname();

  return (href: string) => {
    if (href === "/") {
      return pathname === "/" || HOME_ALIASES.some((prefix) => pathname.startsWith(prefix));
    }
    return pathname.startsWith(href);
  };
}

/** Bottom tab bar — the primary navigation on mobile. */
export function MobileNav() {
  const isActive = useIsActive();

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 backdrop-blur md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="flex">
        {items.map(({ href, label, icon: Icon }) => {
          const active = isActive(href);
          return (
            <li key={href} className="min-w-0 flex-1">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex flex-col items-center gap-0.5 px-0.5 py-2",
                  active ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <Icon className="size-5" strokeWidth={active ? 2.4 : 1.8} />
                {/* Eight tabs is a tight fit at 320px — truncate rather than wrap. */}
                <span className="max-w-full truncate text-[10px] leading-none">{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Sidebar — desktop only. */
export function DesktopNav({ name, image }: { name: string; image: string | null }) {
  const isActive = useIsActive();

  return (
    <aside className="hidden w-56 shrink-0 border-r border-border md:flex md:flex-col">
      <div className="flex items-center gap-2.5 px-4 py-4">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="size-8 rounded-full" />
        ) : (
          <div className="grid size-8 place-items-center rounded-full bg-secondary text-xs font-semibold">
            {name.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="text-xs text-muted-foreground">Personal OS</p>
        </div>
      </div>

      <ul className="flex-1 space-y-0.5 px-2">
        {items.map(({ href, label, icon: Icon }) => {
          const active = isActive(href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors",
                  active
                    ? "bg-secondary font-medium text-foreground"
                    : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                )}
              >
                <Icon className="size-4" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>

      <form action="/api/auth/signout" method="post" className="p-2">
        <button
          type="submit"
          className="w-full rounded-md px-2.5 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-secondary/60 hover:text-foreground"
        >
          Sign out
        </button>
      </form>
    </aside>
  );
}
