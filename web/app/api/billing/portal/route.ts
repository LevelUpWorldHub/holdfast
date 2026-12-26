import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";
import { createLivePortalSession, getBillingMode } from "@/lib/billing";

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const mode = getBillingMode();
  if (mode === "dryrun") {
    return NextResponse.json({
      mode: "dryrun",
      url: "/settings?portal=dryrun",
      message: "Billing is running in dry-run test mode. Manage your simulated subscription in Account Settings.",
    });
  }

  try {
    const sql = getSql();
    const rows = await sql`
      SELECT COALESCE(u.stripe_customer_id, s.stripe_customer_id) AS customer_id
      FROM users u
      LEFT JOIN subscriptions s ON s.user_id = u.id
      WHERE u.id = ${user.id}
      LIMIT 1
    `;
    const customerId = rows[0]?.customer_id ? String(rows[0].customer_id) : null;
    if (!customerId) {
      return NextResponse.json({ error: "No Stripe customer found for this account yet." }, { status: 400 });
    }
    const url = await createLivePortalSession(customerId);
    return NextResponse.json({ mode: "live", url });
  } catch (e) {
    console.error("portal error:", e);
    return NextResponse.json({ error: "Failed to open billing portal." }, { status: 500 });
  }
}
