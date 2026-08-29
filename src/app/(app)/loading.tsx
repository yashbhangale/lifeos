import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Shown while any authenticated page streams in. Every page in this group is
 * `force-dynamic` and most wait on a Google API, so a second of blank screen is
 * the normal case on mobile — this keeps the nav responsive and the layout stable.
 *
 * Deliberately generic: one skeleton for all seven pages beats seven that each
 * drift out of sync with their real layout.
 */
export default function Loading() {
  return (
    <div className="space-y-5">
      <header className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-64" />
      </header>

      {[0, 1, 2].map((i) => (
        <Card key={i}>
          <CardHeader>
            <Skeleton className="h-3 w-20" />
          </CardHeader>
          <CardContent className="space-y-2.5">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
