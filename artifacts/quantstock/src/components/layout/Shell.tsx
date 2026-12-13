import { Link, useLocation } from "wouter";
import {
  Activity,
  Settings,
  Trophy,
  Sun,
  Moon,
  BriefcaseBusiness,
  House,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/hooks/useTheme";
import { SearchCombobox } from "@/components/search/SearchCombobox";
import { MarketToggle } from "@/components/layout/MarketToggle";
import { useMarket } from "@/contexts/MarketContext";

export function Shell({ children }: { readonly children: React.ReactNode }) {
  const [location] = useLocation();
  const { theme, toggle } = useTheme();
  const { market } = useMarket();
  const showHeaderSearch = location !== "/";

  const navItems = [
    { href: "/", label: "Home", icon: House, active: location === "/" },
    {
      href: "/rankings",
      label: market === "india" ? "Top 100" : "Top US",
      icon: Trophy,
      active: location === "/rankings",
    },
    {
      href: "/portfolio",
      label: "Portfolio",
      icon: BriefcaseBusiness,
      active: location === "/portfolio",
    },
    {
      href: "/scoring-config",
      label: "Config",
      icon: Settings,
      active: location === "/scoring-config",
    },
  ];

  return (
    <div className="min-h-dvh flex flex-col w-full">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
        <div className="container mx-auto flex h-14 items-center px-3 sm:px-4 md:px-8">
          <Link
            href="/"
            aria-label="QuantStock home"
            className="flex items-center gap-2 mr-2 sm:mr-6 text-foreground hover:opacity-80 transition-opacity"
          >
            <div className="w-8 h-8 shrink-0 rounded bg-primary flex items-center justify-center text-primary-foreground">
              <Activity className="w-5 h-5" />
            </div>
            <span className="font-bold text-base sm:text-lg tracking-tight">
              QuantStock
            </span>
          </Link>

          <div className="flex-1 flex items-center justify-end md:justify-between space-x-2 md:space-x-4">
            <div className="hidden md:flex flex-1 max-w-sm">
              {showHeaderSearch && (
                <SearchCombobox compact className="w-full" />
              )}
            </div>

            <nav
              aria-label="Primary"
              className="hidden md:flex items-center space-x-1"
            >
              <MarketToggle compact />
              <Button
                variant="ghost"
                size="icon"
                onClick={toggle}
                className="h-9 w-9 text-muted-foreground hover:text-foreground"
                aria-label={
                  theme === "dark"
                    ? "Switch to light theme"
                    : "Switch to dark theme"
                }
              >
                {theme === "dark" ? (
                  <Sun className="w-4 h-4" />
                ) : (
                  <Moon className="w-4 h-4" />
                )}
              </Button>
              {navItems.slice(1).map(({ href, label, icon: Icon, active }) => (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    active
                      ? "bg-secondary text-secondary-foreground"
                      : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
                  )}
                >
                  <Icon className="w-4 h-4" />
                  <span>
                    {href === "/scoring-config" ? "Configuration" : label}
                  </span>
                </Link>
              ))}
            </nav>
            <div className="flex md:hidden items-center gap-1">
              <MarketToggle compact />
              <Button
                variant="ghost"
                size="icon"
                onClick={toggle}
                className="h-11 w-11 text-muted-foreground hover:text-foreground"
                aria-label={
                  theme === "dark"
                    ? "Switch to light theme"
                    : "Switch to dark theme"
                }
              >
                {theme === "dark" ? (
                  <Sun className="w-5 h-5" />
                ) : (
                  <Moon className="w-5 h-5" />
                )}
              </Button>
            </div>
          </div>
        </div>
        {showHeaderSearch && (
          <div className="border-t px-3 py-2 md:hidden">
            <SearchCombobox compact className="w-full" />
          </div>
        )}
      </header>

      <main
        id="main-content"
        className="flex-1 flex flex-col w-full pb-20 md:pb-0"
      >
        {children}
      </main>

      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-50 border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="grid grid-cols-4">
          {navItems.map(({ href, label, icon: Icon, active }) => (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-medium transition-colors",
                active
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-5 w-5" />
              <span className="leading-tight">{label}</span>
            </Link>
          ))}
        </div>
      </nav>

      <footer className="py-6 md:py-0 border-t mt-auto bg-card text-card-foreground">
        <div className="container mx-auto flex flex-col md:flex-row items-center justify-between gap-4 md:h-16 px-4 md:px-8">
          <p className="text-sm text-muted-foreground">
            QuantStock engine. Data is for informational purposes.
          </p>
          <div className="flex items-center gap-4 text-sm text-muted-foreground">
            <span>v0.1.0</span>
            <span className="flex items-center gap-1">
              <span
                className="w-2 h-2 rounded-full bg-buy animate-pulse"
                aria-hidden="true"
              />
              <span>API Connected</span>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
