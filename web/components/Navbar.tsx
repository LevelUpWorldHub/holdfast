"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export interface NavUser {
  email: string;
  name: string;
  isAdmin: boolean;
  plan?: string;
  isTest?: boolean;
}

export function Navbar({ user, billingMode = "dryrun" }: { user: NavUser | null; billingMode?: "dryrun" | "live" }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setBusy(true);
    try {
      await fetch("/api/auth/signout", { method: "POST" });
      router.push("/");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#05070a]/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-4">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight text-slate-100">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 font-mono text-xs font-bold text-emerald-400 ring-1 ring-emerald-500/40">
              HF
            </span>
            <span>Holdfast</span>
          </Link>
          {billingMode === "dryrun" && (
            <span className="hidden rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 ring-1 ring-amber-500/30 sm:inline-block">
              Billing: Dry-Run Test Mode
            </span>
          )}
        </div>

        <nav className="flex items-center gap-1.5 text-sm sm:gap-3">
          <Link href="/demo" className="rounded-md px-2.5 py-1.5 text-slate-300 hover:bg-slate-800/70 hover:text-white">
            Demo
          </Link>
          <Link href="/pricing" className="rounded-md px-2.5 py-1.5 text-slate-300 hover:bg-slate-800/70 hover:text-white">
            Pricing
          </Link>
          {user ? (
            <>
              <Link href="/dashboard" className="rounded-md px-2.5 py-1.5 text-slate-200 hover:bg-slate-800/70 hover:text-white">
                Dashboard
              </Link>
              <Link href="/settings" className="rounded-md px-2.5 py-1.5 text-slate-300 hover:bg-slate-800/70 hover:text-white">
                Settings
              </Link>
              {user.isAdmin && (
                <Link
                  href="/admin"
                  className="rounded-md bg-cyan-500/15 px-2.5 py-1.5 font-medium text-cyan-300 ring-1 ring-cyan-500/30 hover:bg-cyan-500/25"
                >
                  Admin
                </Link>
              )}
              <button
                onClick={signOut}
                disabled={busy}
                className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-500 hover:text-white disabled:opacity-50"
              >
                {busy ? "..." : "Sign out"}
              </button>
            </>
          ) : (
            <>
              <Link href="/login" className="rounded-md px-2.5 py-1.5 text-slate-300 hover:bg-slate-800/70 hover:text-white">
                Sign in
              </Link>
              <Link
                href="/signup"
                className="rounded-md bg-emerald-500 px-3 py-1.5 font-medium text-slate-950 hover:bg-emerald-400"
              >
                Start free
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
