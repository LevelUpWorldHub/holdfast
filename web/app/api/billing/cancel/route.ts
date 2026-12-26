import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";
import { getBillingMode } from "@/lib/billing";

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (getBillingMode() === "live") {
    return NextResponse.json({ error: "Use the Stripe Customer Portal to cancel a live subscription." }, { status: 400 });
  }

  const sql = getSql();
  await sql`
    UPDATE subscriptions
    SET plan = 'free', status = 'canceled', plant_seats = 1, unit_amount_cents = 0, mrr_cents = 0, cancel_at_period_end = false, updated_at = now()
    WHERE user_id = ${user.id}
  `;
  await sql`
    INSERT INTO usage_events (user_id, event_type, metadata)
    VALUES (${user.id}, 'billing.dryrun_cancel', '{}'::jsonb)
  `;

  return NextResponse.json({ ok: true });
}
