import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { getCurrentUser } from "@/lib/auth";
import { getBillingMode } from "@/lib/billing";
import { PLANS } from "@/lib/plans";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  const billingMode = getBillingMode();

  return (
    <div className="min-h-screen bg-[#05070a] text-slate-100">
      <Navbar
        user={user ? { email: user.email, name: user.name, isAdmin: user.isAdmin } : null}
        billingMode={billingMode}
      />

      <main className="mx-auto max-w-6xl px-4 pb-24 pt-16">
        <section className="mx-auto max-w-3xl text-center">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
            <span>Industrial Safety Remote · Chiller, HVAC & Cold Storage</span>
          </div>
          <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl">
            Preview the next 15 minutes before you touch a plant setpoint.
          </h1>
          <p className="mt-5 text-lg text-slate-400">
            Holdfast is the one-handed industrial remote with a deterministic physics twin, R1–R4 safety interlocks,
            hold-to-commit actuation, and a SHA-256 hash-chained audit trail.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href={user ? "/dashboard" : "/signup"}
              className="rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              {user ? "Open Dashboard" : "Create Free Account"}
            </Link>
            <Link
              href="/demo"
              className="rounded-lg border border-slate-700 bg-slate-900/70 px-5 py-3 text-sm font-semibold text-slate-200 hover:border-slate-500 hover:text-white"
            >
              Try Interactive Remote Demo
            </Link>
            <Link
              href="/pricing"
              className="rounded-lg px-4 py-3 text-sm font-medium text-slate-300 hover:text-white"
            >
              See Pricing →
            </Link>
          </div>
        </section>

        <section className="mt-20 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              badge: "STEP 1 · DRY-RUN",
              title: "15-Min Physics Twin",
              body: "Every setpoint or stage change simulates thermal load, CHW supply/return, room temps, and kW draw before commit.",
            },
            {
              badge: "STEP 2 · R1–R4",
              title: "Hard Safety Classes",
              body: "R1/R2 bounded writes, R3 dual-operator two-person approval, and R4 (ESTOP, LOTO, safety PLC) refused by design.",
            },
            {
              badge: "STEP 3 · ACTUATE",
              title: "Hold-to-Commit",
              body: "One-handed deliberate hold gesture with idempotency keys, telemetry freshness checks, and read-back verification.",
            },
            {
              badge: "STEP 4 · PROVE",
              title: "Hash-Chained Audit",
              body: "Every preview, approval, commit, and refusal writes an append-only SHA-256 linked receipt verifiable in one tap.",
            },
          ].map((item) => (
            <div key={item.title} className="rounded-xl border border-slate-800 bg-slate-900/40 p-5">
              <div className="font-mono text-[11px] font-semibold tracking-wider text-emerald-400">{item.badge}</div>
              <h3 className="mt-2 text-base font-semibold text-white">{item.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">{item.body}</p>
            </div>
          ))}
        </section>

        <section className="mt-20">
          <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-2xl font-bold text-white">Simple, plant-aligned pricing</h2>
              <p className="mt-1 text-sm text-slate-400">
                Start free on the deterministic twin. Scale to live gateways and unlimited plants.
              </p>
            </div>
            <Link href="/pricing" className="text-sm font-medium text-emerald-400 hover:text-emerald-300">
              Compare plans & subscribe →
            </Link>
          </div>
          <div className="mt-6 grid gap-5 md:grid-cols-3">
            {(["free", "pro", "enterprise"] as const).map((id) => {
              const plan = PLANS[id];
              return (
                <div
                  key={id}
                  className={`rounded-xl border p-6 ${
                    id === "pro"
                      ? "border-emerald-500/50 bg-emerald-950/15"
                      : "border-slate-800 bg-slate-900/40"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-semibold text-white">{plan.name}</h3>
                    {id === "pro" && (
                      <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                        Most Popular
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex items-baseline gap-1">
                    <span className="text-3xl font-bold text-white">
                      ${(plan.monthlyPriceCents / 100).toFixed(0)}
                    </span>
                    <span className="text-sm text-slate-400">
                      {plan.perPlant ? "/mo per plant" : "/mo"}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-slate-400">{plan.tagline}</p>
                  <ul className="mt-4 space-y-2 text-sm text-slate-300">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <span className="mt-0.5 text-emerald-400">✓</span>
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
