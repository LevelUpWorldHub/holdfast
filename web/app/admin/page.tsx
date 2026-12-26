import { redirect } from "next/navigation";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";
import { computeMrrMetrics, type BillingMode, type PlanId, type SubscriptionStatus } from "@/lib/plans";
import { getBillingMode } from "@/lib/billing";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const billingMode = getBillingMode();

  if (!user.isAdmin) {
    return (
      <div className="min-h-screen bg-[#05070a] text-slate-100">
        <Navbar user={{ email: user.email, name: user.name, isAdmin: false }} billingMode={billingMode} />
        <main className="mx-auto max-w-xl px-4 py-20 text-center">
          <h1 className="text-2xl font-bold text-white">403 · Admin Access Required</h1>
          <p className="mt-2 text-sm text-slate-400">
            Your email ({user.email}) is not listed in <code className="text-slate-200">ADMIN_EMAILS</code>.
          </p>
          <Link href="/dashboard" className="mt-6 inline-block rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950">
            Return to Dashboard
          </Link>
        </main>
      </div>
    );
  }

  const sql = getSql();
  const [subscribers, recentEvents, stripeEvents, countRows] = await Promise.all([
    sql`
      SELECT
        u.id AS user_id, u.email, u.name, u.role, u.created_at AS user_created_at,
        s.plan, s.status, s.billing_mode, s.is_test, s.plant_seats,
        s.unit_amount_cents, s.mrr_cents, s.updated_at
      FROM users u
      LEFT JOIN subscriptions s ON s.user_id = u.id
      ORDER BY u.created_at DESC
      LIMIT 200
    `,
    sql`
      SELECT e.id, e.event_type, e.metadata, e.created_at, u.email
      FROM usage_events e
      LEFT JOIN users u ON u.id = e.user_id
      ORDER BY e.created_at DESC
      LIMIT 30
    `,
    sql`
      SELECT event_id, event_type, status, processed_at
      FROM stripe_events
      ORDER BY processed_at DESC
      LIMIT 20
    `,
    sql`
      SELECT
        (SELECT COUNT(*)::int FROM users) AS total_users,
        (SELECT COUNT(*)::int FROM plants) AS total_plants,
        (SELECT COUNT(*)::int FROM audit_logs) AS total_audit_logs
    `,
  ]);

  const mrr = computeMrrMetrics(
    subscribers.map((r) => ({
      plan: ((r.plan as PlanId) || "free"),
      status: ((r.status as SubscriptionStatus) || "active"),
      billing_mode: ((r.billing_mode as BillingMode) || "dryrun"),
      is_test: r.is_test === undefined ? true : Boolean(r.is_test),
      plant_seats: Number(r.plant_seats ?? 1),
      mrr_cents: Number(r.mrr_cents ?? 0),
    })),
  );

  const counts = countRows[0] as { total_users: number; total_plants: number; total_audit_logs: number };

  return (
    <div className="min-h-screen bg-[#05070a] text-slate-100">
      <Navbar user={{ email: user.email, name: user.name, isAdmin: true }} billingMode={billingMode} />
      <main className="mx-auto max-w-6xl px-4 py-10 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">Holdfast Admin Console</h1>
            <p className="text-sm text-slate-400">Live metrics computed directly from Neon Postgres rows.</p>
          </div>
          <span className="rounded-full bg-amber-500/15 px-3 py-1 font-mono text-xs text-amber-300 ring-1 ring-amber-500/30">
            BILLING_MODE={billingMode}
          </span>
        </div>

        {/* KPI Grid */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="text-xs uppercase text-slate-400">Total MRR (DB)</div>
            <div className="mt-1 text-3xl font-bold text-white">${(mrr.totalMrrCents / 100).toFixed(0)}</div>
            <div className="mt-1 text-xs text-slate-400">
              Live: ${(mrr.liveMrrCents / 100).toFixed(0)} · Test: ${(mrr.testMrrCents / 100).toFixed(0)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="text-xs uppercase text-slate-400">Paid Subscribers</div>
            <div className="mt-1 text-3xl font-bold text-emerald-400">{mrr.activePaidSubscribers}</div>
            <div className="mt-1 text-xs text-slate-400">
              Pro: {mrr.byPlan.pro} · Enterprise: {mrr.byPlan.enterprise} · Free: {mrr.byPlan.free}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="text-xs uppercase text-slate-400">Total Signups</div>
            <div className="mt-1 text-3xl font-bold text-white">{counts.total_users}</div>
            <div className="mt-1 text-xs text-slate-400">Active accounts in users table</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="text-xs uppercase text-slate-400">Plants / Audit Receipts</div>
            <div className="mt-1 text-3xl font-bold text-cyan-400">
              {counts.total_plants} / {counts.total_audit_logs}
            </div>
            <div className="mt-1 text-xs text-slate-400">Provisioned plants & hash-chained logs</div>
          </div>
        </div>

        {/* Subscribers Table */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-5">
          <h2 className="mb-4 text-lg font-semibold text-white">Subscribers & Accounts</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Email</th>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Plan</th>
                  <th className="py-2 pr-3">Seats</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">MRR</th>
                  <th className="py-2 pr-3">Mode</th>
                  <th className="py-2">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {subscribers.map((s) => (
                  <tr key={String(s.user_id)}>
                    <td className="py-2 pr-3 font-mono text-slate-200">{String(s.email)}</td>
                    <td className="py-2 pr-3 text-slate-300">{String(s.name)}</td>
                    <td className="py-2 pr-3 font-semibold capitalize text-white">{String(s.plan || "free")}</td>
                    <td className="py-2 pr-3 font-mono text-slate-300">{Number(s.plant_seats ?? 1)}</td>
                    <td className="py-2 pr-3 font-mono text-emerald-300">{String(s.status || "active")}</td>
                    <td className="py-2 pr-3 font-mono text-white">${(Number(s.mrr_cents ?? 0) / 100).toFixed(0)}</td>
                    <td className="py-2 pr-3">
                      {Boolean(s.is_test ?? true) || String(s.billing_mode) === "dryrun" ? (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                          TEST
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                          LIVE
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-slate-400">{new Date(String(s.user_created_at)).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Recent Events & Stripe Webhooks */}
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-5">
            <h2 className="mb-3 text-base font-semibold text-white">Recent Activity Events</h2>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {recentEvents.map((ev) => (
                <div key={Number(ev.id)} className="rounded-lg bg-slate-950/70 px-3 py-2 text-xs">
                  <div className="flex justify-between">
                    <span className="font-mono text-cyan-300">{String(ev.event_type)}</span>
                    <span className="text-slate-500">{new Date(String(ev.created_at)).toLocaleString()}</span>
                  </div>
                  <div className="mt-0.5 text-slate-400">{ev.email ? String(ev.email) : "system"}</div>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-5">
            <h2 className="mb-3 text-base font-semibold text-white">Stripe Webhook Events (Idempotency Log)</h2>
            {stripeEvents.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                No Stripe webhook events received yet (BILLING_MODE={billingMode}).
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {stripeEvents.map((ev) => (
                  <div key={String(ev.event_id)} className="rounded-lg bg-slate-950/70 px-3 py-2 text-xs">
                    <div className="flex justify-between">
                      <span className="font-mono text-emerald-300">{String(ev.event_type)}</span>
                      <span className="text-slate-500">{new Date(String(ev.processed_at)).toLocaleString()}</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500">{String(ev.event_id)}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
