import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await context.params;
  const sql = getSql();
  const deleted = await sql`
    DELETE FROM plants
    WHERE id = ${id} AND owner_user_id = ${user.id}
    RETURNING id
  `;

  if (!deleted.length) {
    return NextResponse.json({ error: "Plant not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, id });
}
