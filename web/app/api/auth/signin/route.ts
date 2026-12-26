import { NextResponse } from "next/server";
import { getSql } from "@/lib/db";
import { createSession, isAdminEmail, normalizeEmail, setSessionCookie, verifyPassword } from "@/lib/auth";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const email = normalizeEmail(String(body.email || ""));
    const password = String(body.password || "");

    if (!email || !password) {
      return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
    }

    const sql = getSql();
    const rows = await sql`
      SELECT id, email, name, password_hash, role
      FROM users
      WHERE email = ${email}
      LIMIT 1
    `;

    if (!rows.length) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const user = rows[0] as { id: string; email: string; name: string; password_hash: string; role: string };
    if (!verifyPassword(password, user.password_hash)) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const effectiveRole = (user.role === "admin" || isAdminEmail(user.email)) ? "admin" : "user";
    if (effectiveRole === "admin" && user.role !== "admin") {
      await sql`UPDATE users SET role = 'admin', updated_at = now() WHERE id = ${user.id}`;
    }

    const { token, expiresAt } = await createSession(user.id);
    await setSessionCookie(token, expiresAt);

    await sql`
      INSERT INTO usage_events (user_id, event_type, metadata)
      VALUES (${user.id}, 'auth.signin', '{}'::jsonb)
    `;

    return NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: effectiveRole,
        isAdmin: effectiveRole === "admin",
      },
    });
  } catch (e) {
    console.error("signin error:", e);
    return NextResponse.json({ error: "Failed to sign in." }, { status: 500 });
  }
}
