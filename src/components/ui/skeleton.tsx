import * as React from "react";
import { cn } from "@/lib/utils";

/** Grey pulsing block, used only by route-level loading.tsx files. */
export function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("animate-pulse rounded-md bg-secondary", className)} {...props} />;
}
