"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";

const NAV_ITEMS = [
  { href: "/vendor/contracts", label: "Contracts" },
  { href: "/vendor/disputes", label: "Disputes" },
  { href: "/vendor/events", label: "Events" },
];

export function HeaderNav() {
  const pathname = usePathname() ?? "";

  return (
    <div className="flex flex-wrap items-center gap-2 sm:gap-3">
      <nav className="flex items-center gap-1" aria-label="Main">
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={clsx("nav-link", active && "nav-link-active font-medium")}
              aria-current={active ? "page" : undefined}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
      <span
        className="hidden items-center gap-1.5 rounded-full border border-accent/20 bg-accentSoft px-2.5 py-0.5 text-[11px] font-medium text-accent sm:inline-flex"
        title="Stripe sandbox / test mode only"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
        Stripe Test Mode
      </span>
    </div>
  );
}
