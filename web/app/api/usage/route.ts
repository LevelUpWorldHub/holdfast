import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sql = getSql();
  const [counts, recent] = await Promise.all([
    sql`
      SELECT event_type, COUNT(*)::int AS count
      FROM usage_events
      WHERE user_id = ${user.id}
      GROUP BY event_type
      ORDER BY count DESC
    `,
    sql`
      SELECT id, plant_id, event_type, metadata, created_at
      FROM usage_events
      WHERE user_id = ${user.id}
      ORDER BY created_at DESC
      LIMIT 40
    `,
  ]);

  return NextResponse.json({ counts, recent });
}
