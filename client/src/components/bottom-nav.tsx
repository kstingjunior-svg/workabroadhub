import { useLocation, Link } from "wouter";
import { Home, Wrench, Briefcase, User, ShoppingBag } from "lucide-react";
import { cn } from "@/lib/utils";

const navItems = [
  { href: "/dashboard", icon: Home, label: "Home" },
  { href: "/tools", icon: Wrench, label: "Tools" },
  { href: "/services", icon: Briefcase, label: "Services" },
  { href: "/my-orders", icon: ShoppingBag, label: "Orders" },
  { href: "/profile", icon: User, label: "Profile" },
];

export function BottomNav() {
  const [location] = useLocation();

  return (
    <nav 
      className="fixed bottom-0 left-0 right-0 z-40 bg-card/95 backdrop-blur-lg border-t shadow-[0_-4px_16px_-8px_rgba(11,27,51,0.12)] safe-area-bottom md:hidden" 
      style={{ zIndex: "var(--z-bottom-nav)" }}
      data-testid="bottom-nav"
      role="navigation"
      aria-label="Main navigation"
    >
      <div className="flex items-center justify-around h-16 px-1" role="menubar">
        {navItems.map((item) => {
          const isActive = location === item.href ||
            (item.href === "/dashboard" && location === "/");
          const Icon = item.icon;

          return (
            // 2026-12 redesign: one interactive element per item (was a
            // <button> nested in a link), brand emerald active state.
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex-1 min-w-0 flex flex-col items-center justify-center h-14 rounded-xl transition-colors touch-target-min focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isActive ? "text-primary" : "text-muted-foreground active:scale-95"
              )}
              data-testid={`nav-${item.label.toLowerCase()}`}
              role="menuitem"
              aria-current={isActive ? "page" : undefined}
              aria-label={`Navigate to ${item.label}`}
            >
              <span className={cn(
                "relative px-3.5 py-1.5 rounded-full transition-colors",
                isActive && "bg-primary/10"
              )}>
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className={cn("text-[11px] mt-0.5", isActive ? "font-bold" : "font-medium")}>
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
