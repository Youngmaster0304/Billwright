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
                <svg
                  viewBox="0 0 32 32"
                  fill="none"
                  aria-hidden="true"
                  className="h-7 w-7 shrink-0"
                >
                  <rect width="32" height="32" rx="7" fill="#1f4e8c" />
                  <path
                    d="M9.5 7.5h8.2l4.8 4.8v11.2a1.5 1.5 0 0 1-1.5 1.5h-11.5a1.5 1.5 0 0 1-1.5-1.5v-14.5a1.5 1.5 0 0 1 1.5-1.5Z"
                    fill="#ffffff"
                  />
                  <path
                    d="M17.5 7.5v4a1 1 0 0 0 1 1h4"
                    stroke="#1f4e8c"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M11 13.5h5M11 17h7.5"
                    stroke="#1f4e8c"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                  <circle cx="22.5" cy="22.5" r="5.5" fill="#1f6b45" stroke="#ffffff" strokeWidth="1.5" />
                  <path
                    d="m20.2 22.6 1.5 1.5 3.1-3.2"
                    stroke="#ffffff"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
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
