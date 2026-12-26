import { redirect } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { DashboardClient } from "@/components/DashboardClient";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";
import { getEntitlements } from "@/lib/plans";
import { getBillingMode } from "@/lib/billing";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ checkout?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const params = await searchParams;
  const billingMode = getBillingMode();
  const entitlements = getEntitlements(user.subscription);
  const sql = getSql();

  const [plants, audit, usageCounts, usageEvents] = await Promise.all([
    sql`
      SELECT id, name, location, gateway_url, status, safety_tier, created_at
      FROM plants
      WHERE owner_user_id = ${user.id}
      ORDER BY created_at ASC
    `,
    sql`
      SELECT id, seq, plant_id, event, actor, tag, content_hash, prev_hash, entry_hash, created_at
      FROM audit_logs
      WHERE user_id = ${user.id}
      ORDER BY id DESC
      LIMIT 50
    `,
    sql`
      SELECT event_type, COUNT(*)::int AS count
      FROM usage_events
      WHERE user_id = ${user.id}
      GROUP BY event_type
      ORDER BY count DESC
    `,
    sql`
      SELECT id, event_type, metadata, created_at
      FROM usage_events
      WHERE user_id = ${user.id}
      ORDER BY created_at DESC
      LIMIT 30
    `,
  ]);

  const checkoutBanner =
    params.checkout === "dryrun_success"
      ? "Dry-run test subscription activated! Your plan is labeled TEST and no real card was charged."
      : params.checkout === "success"
        ? "Subscription activated! Welcome to Holdfast."
        : null;

  return (
    <div className="min-h-screen bg-[#05070a] text-slate-100">
      <Navbar
        user={{ email: user.email, name: user.name, isAdmin: user.isAdmin }}
        billingMode={billingMode}
      />
      <main className="mx-auto max-w-6xl px-4 py-8">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">{user.orgName || "Plant Operations"}</h1>
            <p className="text-sm text-slate-400">Signed in as {user.email}</p>
          </div>
        </div>
        <DashboardClient
          initialPlants={plants.map((p) => ({
            id: String(p.id),
            name: String(p.name),
            location: String(p.location || ""),
            gateway_url: p.gateway_url ? String(p.gateway_url) : null,
            status: String(p.status),
            safety_tier: String(p.safety_tier),
            created_at: String(p.created_at),
          }))}
          initialAudit={audit.map((r) => ({
            id: Number(r.id),
            seq: Number(r.seq),
            plant_id: r.plant_id ? String(r.plant_id) : null,
            event: String(r.event),
            actor: String(r.actor),
            tag: r.tag ? String(r.tag) : null,
            content_hash: String(r.content_hash),
            prev_hash: String(r.prev_hash),
            entry_hash: String(r.entry_hash),
            created_at: String(r.created_at),
          }))}
          initialUsageCounts={usageCounts.map((c) => ({
            event_type: String(c.event_type),
            count: Number(c.count),
          }))}
          initialUsageEvents={usageEvents.map((e) => ({
            id: Number(e.id),
            event_type: String(e.event_type),
            metadata: (e.metadata as Record<string, unknown>) || {},
            created_at: String(e.created_at),
          }))}
          plan={user.subscription.plan}
          status={user.subscription.status}
          isTest={user.subscription.is_test}
          billingMode={billingMode}
          plantSeats={user.subscription.plant_seats}
          mrrCents={user.subscription.mrr_cents}
          maxPlants={Number.isFinite(entitlements.maxPlants) ? entitlements.maxPlants : null}
          liveGateway={entitlements.liveGateway}
          checkoutBanner={checkoutBanner}
        />
      </main>
    </div>
  );
}
