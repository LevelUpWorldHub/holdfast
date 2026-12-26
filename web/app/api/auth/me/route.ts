import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/plans";
import { getBillingMode } from "@/lib/billing";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ user: null, billingMode: getBillingMode() }, { status: 401 });
  }
  const entitlements = getEntitlements(user.subscription);
  return NextResponse.json({
    user,
    entitlements: {
      ...entitlements,
      maxPlants: Number.isFinite(entitlements.maxPlants) ? entitlements.maxPlants : null,
      maxAuditReceipts: Number.isFinite(entitlements.maxAuditReceipts) ? entitlements.maxAuditReceipts : null,
    },
    billingMode: getBillingMode(),
  });
}
