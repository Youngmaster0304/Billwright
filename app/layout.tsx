import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Billwright — contract to verified billing",
  description:
    "Turn signed enterprise contracts into Stripe billing, verified line by line against an independent calculator.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="min-h-screen">
          <header className="border-b border-line bg-surface/80 backdrop-blur">
            <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
              <Link href="/vendor/contracts" className="flex items-center gap-2.5">
                <img src="/logo.svg" alt="" className="h-6 w-6" />
                <span className="text-base font-semibold tracking-tight">Billwright</span>
                <span className="hidden text-xs text-muted sm:inline">Contract → verified Stripe billing</span>
              </Link>
              <nav className="flex items-center gap-1" aria-label="Main">
                <Link className="nav-link" href="/vendor/contracts">
                  Contracts
                </Link>
                <Link className="nav-link" href="/vendor/disputes">
                  Disputes
                </Link>
                <Link className="nav-link" href="/vendor/events">
                  Events
                </Link>
              </nav>
            </div>
          </header>
          <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">{children}</main>
          <footer className="mx-auto max-w-[1400px] px-4 pb-8 pt-2 text-xs text-muted sm:px-6">
            Test mode only. Money is computed in code, never by the model.
          </footer>
        </div>
      </body>
    </html>
  );
}
