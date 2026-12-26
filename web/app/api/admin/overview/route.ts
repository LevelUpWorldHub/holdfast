import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";
import { computeMrrMetrics, type BillingMode, type PlanId, type SubscriptionStatus } from "@/lib/plans";
import { getBillingMode } from "@/lib/billing";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!user.isAdmin) return NextResponse.json({ error: "Forbidden: admin access required." }, { status: 403 });

  const sql = getSql();
  const [subscribers, signups, recentEvents, stripeEvents, counts] = await Promise.all([
    sql`
      SELECT
        u.id AS user_id, u.email, u.name, u.role, u.created_at AS user_created_at,
        s.plan, s.status, s.billing_mode, s.is_test, s.plant_seats,
        s.unit_amount_cents, s.mrr_cents, s.current_period_end, s.updated_at
      FROM users u
      LEFT JOIN subscriptions s ON s.user_id = u.id
      ORDER BY u.created_at DESC
      LIMIT 200
    `,
    sql`
      SELECT id, email, name, role, created_at
      FROM users
      ORDER BY created_at DESC
      LIMIT 25
    `,
    sql`
      SELECT e.id, e.event_type, e.metadata, e.created_at, u.email
      FROM usage_events e
      LEFT JOIN users u ON u.id = e.user_id
      ORDER BY e.created_at DESC
      LIMIT 40
    `,
    sql`
      SELECT event_id, event_type, status, processed_at
      FROM stripe_events
      ORDER BY processed_at DESC
      LIMIT 25
    `,
    sql`
      SELECT
        (SELECT COUNT(*)::int FROM users) AS total_users,
        (SELECT COUNT(*)::int FROM plants) AS total_plants,
        (SELECT COUNT(*)::int FROM audit_logs) AS total_audit_logs,
        (SELECT COUNT(*)::int FROM usage_events) AS total_usage_events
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

  return NextResponse.json({
    billingMode: getBillingMode(),
    counts: counts[0],
    mrr,
    subscribers,
    signups,
    recentEvents,
    stripeEvents,
  });
}
