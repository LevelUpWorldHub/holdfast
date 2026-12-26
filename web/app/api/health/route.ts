import { NextResponse } from "next/server";
import { getSql, hasDatabase } from "@/lib/db";
import { getBillingMode } from "@/lib/billing";

export const dynamic = "force-dynamic";

export async function GET() {
  let dbStatus = "unconfigured";
  if (hasDatabase()) {
    try {
      const sql = getSql();
      await sql`SELECT 1 AS ok`;
      dbStatus = "connected";
    } catch (e) {
      return NextResponse.json(
        { ok: false, db: "error", error: String(e), billingMode: getBillingMode() },
        { status: 503 },
      );
    }
  }
  return NextResponse.json({
    ok: true,
    service: "holdfast-saas",
    db: dbStatus,
    billingMode: getBillingMode(),
    ts: new Date().toISOString(),
  });
}
