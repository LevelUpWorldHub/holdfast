import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getSql } from "@/lib/db";
import { getEntitlements } from "@/lib/plans";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sql = getSql();
  const plants = await sql`
    SELECT id, org_id, name, location, gateway_url, status, safety_tier, created_at, updated_at
    FROM plants
    WHERE owner_user_id = ${user.id}
    ORDER BY created_at ASC
  `;
  const entitlements = getEntitlements(user.subscription);
  return NextResponse.json({
    plants,
    maxPlants: Number.isFinite(entitlements.maxPlants) ? entitlements.maxPlants : null,
    effectivePlan: entitlements.effectivePlan,
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const entitlements = getEntitlements(user.subscription);
  const sql = getSql();
  const countRows = await sql`SELECT COUNT(*)::int AS cnt FROM plants WHERE owner_user_id = ${user.id}`;
  const currentCount = Number(countRows[0]?.cnt ?? 0);

  if (currentCount >= entitlements.maxPlants) {
    return NextResponse.json(
      {
        error: `Plan limit reached (${currentCount}/${entitlements.maxPlants} plants on ${entitlements.effectivePlan}). Upgrade to Pro ($49/mo per plant) or Enterprise ($299/mo unlimited).`,
        code: "PLAN_LIMIT_REACHED",
      },
      { status: 403 },
    );
  }

  const body = await req.json();
  const name = String(body.name || "").trim();
  const location = String(body.location || "").trim();
  const gatewayUrl = body.gatewayUrl ? String(body.gatewayUrl).trim() : null;

  if (!name) {
    return NextResponse.json({ error: "Plant name is required." }, { status: 400 });
  }
  if (gatewayUrl && !entitlements.liveGateway) {
    return NextResponse.json(
      { error: "Live gateway connections require a Pro or Enterprise subscription.", code: "GATEWAY_REQUIRES_PRO" },
      { status: 403 },
    );
  }

  let orgId = user.orgId;
  if (!orgId) {
    const slug = `org-${user.id.slice(0, 8)}`;
    const createdOrg = await sql`
      INSERT INTO orgs (owner_user_id, name, slug)
      VALUES (${user.id}, ${user.name + "'s Ops"}, ${slug})
      ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `;
    orgId = String(createdOrg[0].id);
  }

  const rows = await sql`
    INSERT INTO plants (org_id, owner_user_id, name, location, gateway_url, status, safety_tier)
    VALUES (${orgId}, ${user.id}, ${name}, ${location}, ${gatewayUrl}, 'online', ${entitlements.r3DualOperator ? "R1-R3" : "R1-R2"})
    RETURNING id, org_id, name, location, gateway_url, status, safety_tier, created_at
  `;
  const plant = rows[0];

  await sql`
    INSERT INTO usage_events (user_id, plant_id, event_type, metadata)
    VALUES (${user.id}, ${String(plant.id)}, 'plant.created', ${JSON.stringify({ name })}::jsonb)
  `;

  return NextResponse.json({ plant }, { status: 201 });
}
