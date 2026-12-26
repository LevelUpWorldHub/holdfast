import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";
import { computePlanMrrCents, type PlanId } from "@/lib/plans";
import { createLiveCheckoutSession, getBillingMode } from "@/lib/billing";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const plan = String(body.plan || "pro") as PlanId;
    const plantSeats = Math.max(1, Math.min(50, Number(body.plantSeats || 1)));

    if (plan !== "pro" && plan !== "enterprise") {
      return NextResponse.json({ error: "Invalid plan. Choose 'pro' or 'enterprise'." }, { status: 400 });
    }

    const mode = getBillingMode();
    const sql = getSql();

    if (mode === "live") {
      const uRows = await sql`SELECT stripe_customer_id FROM users WHERE id = ${user.id} LIMIT 1`;
      const stripeCustomerId = uRows[0]?.stripe_customer_id ? String(uRows[0].stripe_customer_id) : null;
      const url = await createLiveCheckoutSession({
        userId: user.id,
        email: user.email,
        plan,
        plantSeats,
        stripeCustomerId,
      });
      return NextResponse.json({ mode: "live", url });
    }

    // Dry-run mode: simulate subscription activation with explicit test flag, no real charges
    const { unitAmountCents, mrrCents, seats } = computePlanMrrCents(plan, plantSeats);
    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const simSubId = `dryrun_sub_${user.id.slice(0, 8)}_${Date.now()}`;

    const subRows = await sql`
      INSERT INTO subscriptions (
        user_id, org_id, plan, status, billing_mode, is_test,
        plant_seats, unit_amount_cents, mrr_cents,
        stripe_subscription_id, current_period_end, cancel_at_period_end, updated_at
      )
      VALUES (
        ${user.id}, ${user.orgId}, ${plan}, 'active', 'dryrun', true,
        ${seats}, ${unitAmountCents}, ${mrrCents},
        ${simSubId}, ${periodEnd}, false, now()
      )
      ON CONFLICT (user_id) DO UPDATE SET
        plan = EXCLUDED.plan,
        status = 'active',
        billing_mode = 'dryrun',
        is_test = true,
        plant_seats = EXCLUDED.plant_seats,
        unit_amount_cents = EXCLUDED.unit_amount_cents,
        mrr_cents = EXCLUDED.mrr_cents,
        stripe_subscription_id = EXCLUDED.stripe_subscription_id,
        current_period_end = EXCLUDED.current_period_end,
        cancel_at_period_end = false,
        updated_at = now()
      RETURNING *
    `;

    await sql`
      INSERT INTO usage_events (user_id, event_type, metadata)
      VALUES (${user.id}, 'billing.dryrun_checkout', ${JSON.stringify({ plan, seats, mrrCents, isTest: true })}::jsonb)
    `;

    return NextResponse.json({
      mode: "dryrun",
      isTest: true,
      subscription: subRows[0],
      url: "/dashboard?checkout=dryrun_success",
    });
  } catch (e) {
    console.error("checkout error:", e);
    return NextResponse.json({ error: "Checkout failed." }, { status: 500 });
  }
}
