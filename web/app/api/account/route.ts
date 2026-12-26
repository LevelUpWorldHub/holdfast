import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ user });
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const name = String(body.name || "").trim();
  const orgName = String(body.orgName || "").trim();

  const sql = getSql();
  if (name) {
    await sql`UPDATE users SET name = ${name}, updated_at = now() WHERE id = ${user.id}`;
  }
  if (orgName && user.orgId) {
    await sql`UPDATE orgs SET name = ${orgName} WHERE id = ${user.orgId} AND owner_user_id = ${user.id}`;
  }

  const updated = await getCurrentUser();
  return NextResponse.json({ user: updated });
}
