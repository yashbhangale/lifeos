import { requireUser } from "@/lib/auth";
import { DesktopNav, MobileNav } from "@/components/nav";

/**
 * Shell for every authenticated page. `/signin` sits outside this route group,
 * so it renders without navigation.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  return (
    <div className="flex min-h-dvh">
      <DesktopNav name={user.firstName} image={user.image} />

      {/* pb-20 clears the mobile tab bar. */}
      <main className="min-w-0 flex-1 pb-20 md:pb-0">
        <div className="mx-auto w-full max-w-2xl px-4 py-5 md:px-8 md:py-8">{children}</div>
      </main>

      <MobileNav />
    </div>
  );
}
