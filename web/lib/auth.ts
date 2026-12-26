import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getSql } from "./db";
import type { PlanId, SubscriptionStatus, BillingMode } from "./plans";

export const SESSION_COOKIE_NAME = "holdfast_session";
const SESSION_TTL_DAYS = 30;
const SCRYPT_KEYLEN = 64;

function getAuthSecret(): string {
  return process.env.AUTH_SECRET || "holdfast-dev-secret-change-in-production";
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isAdminEmail(email: string): boolean {
  const raw = process.env.ADMIN_EMAILS || "";
  if (!raw.trim()) return false;
  const target = normalizeEmail(email);
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(target);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, keyHex] = parts;
  const expected = Buffer.from(keyHex, "hex");
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return crypto.createHmac("sha256", getAuthSecret()).update(token).digest("hex");
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: "user" | "admin";
  isAdmin: boolean;
  orgId: string | null;
  orgName: string | null;
  subscription: {
    plan: PlanId;
    status: SubscriptionStatus;
    billing_mode: BillingMode;
    is_test: boolean;
    plant_seats: number;
    unit_amount_cents: number;
    mrr_cents: number;
    current_period_end: string | null;
    cancel_at_period_end: boolean;
  };
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const sql = getSql();
  const id = crypto.randomUUID();
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await sql`
    INSERT INTO sessions (id, user_id, token_hash, expires_at)
    VALUES (${id}, ${userId}, ${tokenHash}, ${expiresAt.toISOString()})
  `;
  return { token, expiresAt };
}

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    try {
      const sql = getSql();
      const tokenHash = hashSessionToken(token);
      await sql`DELETE FROM sessions WHERE token_hash = ${tokenHash}`;
    } catch {
      // ignore db cleanup errors on signout
    }
  }
  store.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  try {
    const sql = getSql();
    const tokenHash = hashSessionToken(token);
    const rows = await sql`
      SELECT
        u.id, u.email, u.name, u.role,
        o.id AS org_id, o.name AS org_name,
        sub.plan, sub.status AS sub_status, sub.billing_mode, sub.is_test,
        sub.plant_seats, sub.unit_amount_cents, sub.mrr_cents,
        sub.current_period_end, sub.cancel_at_period_end
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN orgs o ON o.owner_user_id = u.id
      LEFT JOIN subscriptions sub ON sub.user_id = u.id
      WHERE s.token_hash = ${tokenHash}
        AND s.expires_at > now()
      LIMIT 1
    `;

    if (!rows.length) return null;
    const r = rows[0] as Record<string, unknown>;
    const email = String(r.email);
    const role = (r.role === "admin" || isAdminEmail(email)) ? "admin" : "user";

    return {
      id: String(r.id),
      email,
      name: String(r.name),
      role,
      isAdmin: role === "admin",
      orgId: r.org_id ? String(r.org_id) : null,
      orgName: r.org_name ? String(r.org_name) : null,
      subscription: {
        plan: (r.plan as PlanId) || "free",
        status: (r.sub_status as SubscriptionStatus) || "active",
        billing_mode: (r.billing_mode as BillingMode) || "dryrun",
        is_test: r.is_test === undefined ? true : Boolean(r.is_test),
        plant_seats: Number(r.plant_seats ?? 1),
        unit_amount_cents: Number(r.unit_amount_cents ?? 0),
        mrr_cents: Number(r.mrr_cents ?? 0),
        current_period_end: r.current_period_end ? String(r.current_period_end) : null,
        cancel_at_period_end: Boolean(r.cancel_at_period_end ?? false),
      },
    };
  } catch {
    return null;
  }
}
