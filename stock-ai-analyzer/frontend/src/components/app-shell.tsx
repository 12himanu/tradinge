"use client";

import {
  Activity,
  BarChart3,
  BookOpen,
  CalendarClock,
  ClipboardCheck,
  Database,
  Flame,
  History,
  LayoutDashboard,
  LineChart,
  ListChecks,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Radar,
  Settings,
  Sigma,
  Sparkles,
  SquareTerminal,
  Upload,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isUnauthenticated, useLogout, useMe } from "@/features/auth/queries";
import { HealthIndicator } from "@/features/health/health-indicator";
import { cn } from "@/lib/utils";

type NavItem = { href: string; label: string; icon: LucideIcon; hint: string };
type NavGroup = { title: string; items: NavItem[] };

/** Every screen in the app, grouped by the question it answers. */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Today",
    items: [
      {
        href: "/dashboard",
        label: "Dashboard",
        icon: LayoutDashboard,
        hint: "The hotlist and what to do today",
      },
      {
        href: "/hotlist",
        label: "Hotlist",
        icon: ListChecks,
        hint: "What to buy, hold, sell or wait on today",
      },
      {
        href: "/pulse",
        label: "What's working",
        icon: Activity,
        hint: "Day, week and month: what's moving, and quick-trend signals",
      },
      { href: "/scanner", label: "Scanner", icon: Radar, hint: "Every stock, read and ranked" },
      {
        href: "/forecast",
        label: "Forecast",
        icon: CalendarClock,
        hint: "How a stock has moved after days like today",
      },
      {
        href: "/terminal",
        label: "Terminal",
        icon: SquareTerminal,
        hint: "Multi-panel workspace with a command bar (NABIL GP)",
      },
    ],
  },
  {
    title: "Portfolios & models",
    items: [
      {
        href: "/alpha",
        label: "Alpha portfolio",
        icon: Sparkles,
        hint: "Ten shares, about 3 months each, reviewed weekly",
      },
      {
        href: "/paper-trading",
        label: "Paper trading",
        icon: Wallet,
        hint: "The alpha portfolio as an NPR account, with real fees and tax",
      },
      {
        href: "/quant",
        label: "Quant model",
        icon: Sigma,
        hint: "The Simons-style ranking and how it does on NEPSE",
      },
      {
        href: "/investors",
        label: "Investor styles",
        icon: Users,
        hint: "Which shares fit Buffett, Templeton and others",
      },
    ],
  },
  {
    title: "Reports",
    items: [
      {
        href: "/reports/hotlist",
        label: "Hotlist report",
        icon: Flame,
        hint: "What the hotlist said, and what happened next",
      },
      {
        href: "/reports/alpha",
        label: "Alpha report",
        icon: LineChart,
        hint: "Every pick, every week's additions, day by day",
      },
      {
        href: "/reports/pulse",
        label: "What's working report",
        icon: ClipboardCheck,
        hint: "Signals, trending shares and gainers, checked against the next sessions",
      },
      {
        href: "/performance",
        label: "Performance",
        icon: BarChart3,
        hint: "Your analyses and scanner BUYs against outcomes",
      },
    ],
  },
  {
    title: "My work",
    items: [
      {
        href: "/analyze",
        label: "Analyze a chart",
        icon: Upload,
        hint: "Upload a chart screenshot",
      },
      { href: "/history", label: "History", icon: History, hint: "Past analyses" },
      { href: "/journal", label: "Journal", icon: BookOpen, hint: "Your trades, P&L and R" },
    ],
  },
  {
    title: "System",
    items: [
      { href: "/market-data", label: "Market data", icon: Database, hint: "Sync prices and scans" },
      { href: "/settings", label: "Settings", icon: Settings, hint: "Capital, risk and fees" },
    ],
  },
];

const COLLAPSED_KEY = "sidebar-collapsed";

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const me = useMe();
  const logout = useLogout();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (isUnauthenticated(me.error)) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [me.error, pathname, router]);

  useEffect(() => {
    // Read after mount: the server render has no storage, and a mismatch would warn.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsed(window.localStorage.getItem(COLLAPSED_KEY) === "1");
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMobileOpen(false);
  }, [pathname]);

  if (!me.data) {
    if (me.error && !isUnauthenticated(me.error)) {
      return (
        <main className="mx-auto w-full max-w-lg px-4 py-16">
          <Alert variant="destructive">
            <AlertTitle>Can&apos;t load your account</AlertTitle>
            <AlertDescription>
              {me.error.message}
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => void me.refetch()}
              >
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        </main>
      );
    }
    return (
      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  async function signOut() {
    await logout.mutateAsync().catch(() => undefined);
    router.replace("/login");
  }

  function toggleCollapsed() {
    setCollapsed((was) => {
      window.localStorage.setItem(COLLAPSED_KEY, was ? "0" : "1");
      return !was;
    });
  }

  // The terminal is a full-screen workspace of its own: signed in, but without the sidebar.
  if (pathname === "/terminal" || pathname.startsWith("/terminal/")) return <>{children}</>;

  const userName = me.data.name;

  return (
    <div className="flex min-h-full flex-1">
      {/* Desktop sidebar */}
      <aside
        className={cn(
          "sticky top-0 hidden h-svh shrink-0 flex-col border-r bg-sidebar transition-[width] lg:flex",
          collapsed ? "w-16" : "w-64",
        )}
      >
        <div className="flex h-14 items-center gap-2 border-b px-3">
          {collapsed ? null : (
            <Link
              href="/dashboard"
              className="flex min-w-0 items-center gap-2 font-semibold tracking-tight"
            >
              <span
                className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground"
                aria-hidden
              >
                <LineChart className="size-4" />
              </span>
              <span className="truncate">Stock AI Analyzer</span>
            </Link>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
          </Button>
        </div>
        <SidebarNav pathname={pathname} collapsed={collapsed} />
        <SidebarFooter collapsed={collapsed} userName={userName} onSignOut={() => void signOut()} />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close menu"
            className="absolute inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col border-r bg-background shadow-xl">
            <div className="flex h-14 items-center justify-between border-b px-3">
              <span className="font-semibold tracking-tight">Stock AI Analyzer</span>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setMobileOpen(false)}
                aria-label="Close menu"
              >
                <X aria-hidden />
              </Button>
            </div>
            <SidebarNav pathname={pathname} collapsed={false} />
            <SidebarFooter collapsed={false} userName={userName} onSignOut={() => void signOut()} />
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/95 px-4 backdrop-blur lg:hidden">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
          >
            <Menu aria-hidden />
          </Button>
          <Link href="/dashboard" className="font-semibold tracking-tight">
            Stock AI Analyzer
          </Link>
          <div className="ml-auto">
            <HealthIndicator />
          </div>
        </header>

        {/* Wide tables (hotlist, scanner) use the room a large screen has; the cap only stops lines
            getting unreadably long on ultra-wide monitors. */}
        <main className="mx-auto w-full min-w-0 max-w-[1680px] flex-1 px-3 py-5 sm:px-4 sm:py-8 lg:px-8 2xl:px-10">
          {children}
        </main>
      </div>
    </div>
  );
}

function SidebarNav({ pathname, collapsed }: { pathname: string; collapsed: boolean }) {
  return (
    <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-3">
      {NAV_GROUPS.map((group) => (
        <div key={group.title} className="mb-4">
          {collapsed ? (
            <div className="mx-2 mb-2 border-t" aria-hidden />
          ) : (
            <p className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              {group.title}
            </p>
          )}
          <ul className="grid gap-0.5">
            {group.items.map(({ href, label, icon: Icon, hint }) => {
              const active = pathname === href || pathname.startsWith(`${href}/`);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    title={collapsed ? `${label}: ${hint}` : hint}
                    className={cn(
                      "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors",
                      collapsed && "justify-center",
                      active
                        ? "relative bg-sidebar-accent font-medium text-sidebar-accent-foreground before:absolute before:inset-y-1.5 before:-left-2 before:w-0.5 before:rounded-full before:bg-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden />
                    {collapsed ? <span className="sr-only">{label}</span> : label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function SidebarFooter({
  collapsed,
  userName,
  onSignOut,
}: {
  collapsed: boolean;
  userName: string;
  onSignOut: () => void;
}) {
  const signOut = (
    <Button variant="ghost" size="icon" onClick={onSignOut} aria-label="Sign out" title="Sign out">
      <LogOut aria-hidden />
    </Button>
  );

  if (collapsed) {
    return <div className="flex flex-col items-center gap-2 border-t p-2">{signOut}</div>;
  }

  return (
    <div className="grid gap-2 border-t p-3">
      <HealthIndicator />
      <div className="flex items-center gap-2">
        <span
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold"
          aria-hidden
        >
          {userName.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{userName}</span>
        {signOut}
      </div>
    </div>
  );
}
