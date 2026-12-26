import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const plantId = searchParams.get("plantId");
  const limit = Math.min(200, Math.max(1, Number(searchParams.get("limit") || 50)));

  const sql = getSql();
  const rows = plantId
    ? await sql`
        SELECT id, seq, plant_id, event, actor, tag, payload, content_hash, prev_hash, entry_hash, created_at
        FROM audit_logs
        WHERE user_id = ${user.id} AND plant_id = ${plantId}
        ORDER BY id DESC
        LIMIT ${limit}
      `
    : await sql`
        SELECT id, seq, plant_id, event, actor, tag, payload, content_hash, prev_hash, entry_hash, created_at
        FROM audit_logs
        WHERE user_id = ${user.id}
        ORDER BY id DESC
        LIMIT ${limit}
      `;

  return NextResponse.json({ receipts: rows });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const plantId = body.plantId ? String(body.plantId) : null;
    const seq = Number(body.seq ?? 0);
    const event = String(body.event || "COMMAND");
    const actor = String(body.actor || user.email);
    const tag = body.tag ? String(body.tag) : null;
    const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
    const contentHash = String(body.content_hash || "").slice(0, 64).padEnd(64, "0");
    const prevHash = String(body.prev_hash || "").slice(0, 64).padEnd(64, "0");
    const entryHash = String(body.entry_hash || "").slice(0, 64);

    if (!entryHash || entryHash.length !== 64) {
      return NextResponse.json({ error: "Valid 64-char entry_hash required." }, { status: 400 });
    }

    const sql = getSql();
    await sql`
      INSERT INTO audit_logs (seq, user_id, plant_id, event, actor, tag, payload, content_hash, prev_hash, entry_hash)
      VALUES (${seq}, ${user.id}, ${plantId}, ${event}, ${actor}, ${tag}, ${JSON.stringify(payload)}::jsonb, ${contentHash}, ${prevHash}, ${entryHash})
      ON CONFLICT (entry_hash) DO NOTHING
    `;

    await sql`
      INSERT INTO usage_events (user_id, plant_id, event_type, metadata)
      VALUES (${user.id}, ${plantId}, ${"remote." + event.toLowerCase()}, ${JSON.stringify({ tag, seq })}::jsonb)
    `;

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (e) {
    console.error("audit POST error:", e);
    return NextResponse.json({ error: "Failed to persist audit receipt." }, { status: 500 });
  }
}
