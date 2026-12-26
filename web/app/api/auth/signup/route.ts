import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSql } from "@/lib/db";
import { createSession, hashPassword, isAdminEmail, normalizeEmail, setSessionCookie } from "@/lib/auth";
import { getBillingMode } from "@/lib/billing";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const email = normalizeEmail(String(body.email || ""));
    const password = String(body.password || "");
    const name = String(body.name || "").trim() || email.split("@")[0];
    const orgName = String(body.orgName || "").trim() || `${name}'s Plant Ops`;

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "Password must be at least 8 characters." }, { status: 400 });
    }

    const sql = getSql();
    const existing = await sql`SELECT id FROM users WHERE email = ${email} LIMIT 1`;
    if (existing.length > 0) {
      return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });
    }

    const role = isAdminEmail(email) ? "admin" : "user";
    const passwordHash = hashPassword(password);

    const userRows = await sql`
      INSERT INTO users (email, name, password_hash, role)
      VALUES (${email}, ${name}, ${passwordHash}, ${role})
      RETURNING id, email, name, role
    `;
    const user = userRows[0] as { id: string; email: string; name: string; role: string };

    const slugBase = orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "plant-ops";
    const slug = `${slugBase}-${crypto.randomBytes(3).toString("hex")}`;

    const orgRows = await sql`
      INSERT INTO orgs (owner_user_id, name, slug)
      VALUES (${user.id}, ${orgName}, ${slug})
      RETURNING id, name
    `;
    const org = orgRows[0] as { id: string; name: string };

    const billingMode = getBillingMode();
    await sql`
      INSERT INTO subscriptions (user_id, org_id, plan, status, billing_mode, is_test, plant_seats, unit_amount_cents, mrr_cents)
      VALUES (${user.id}, ${org.id}, 'free', 'active', ${billingMode}, ${billingMode === "dryrun"}, 1, 0, 0)
    `;

    // Seed 1 default sandbox plant so the operator can use the remote immediately
    const plantRows = await sql`
      INSERT INTO plants (org_id, owner_user_id, name, location, status, safety_tier)
      VALUES (${org.id}, ${user.id}, 'Cold Storage Plant #1 (Sandbox Twin)', 'Demo Facility · 2 Chillers / 2 Cold Rooms', 'online', 'R1-R3')
      RETURNING id
    `;
    const plantId = String(plantRows[0].id);

    await sql`
      INSERT INTO usage_events (user_id, plant_id, event_type, metadata)
      VALUES (${user.id}, ${plantId}, 'auth.signup', ${JSON.stringify({ role, plan: "free" })}::jsonb)
    `;

    const { token, expiresAt } = await createSession(user.id);
    await setSessionCookie(token, expiresAt);

    return NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          isAdmin: user.role === "admin",
          orgId: org.id,
          orgName: org.name,
        },
      },
      { status: 201 },
    );
  } catch (e) {
    console.error("signup error:", e);
    return NextResponse.json({ error: "Failed to create account." }, { status: 500 });
  }
}
