import crypto from "node:crypto";
import Stripe from "stripe";
import { getSql } from "./db";
import { computePlanMrrCents, type BillingMode, type PlanId, type SubscriptionStatus } from "./plans";

export function getPaymentLinkBase(plan: "pro" | "enterprise"): string | null {
  const url =
    plan === "enterprise"
      ? process.env.STRIPE_PAYMENT_LINK_ENTERPRISE
      : process.env.STRIPE_PAYMENT_LINK_PRO;
  return url && url.trim() ? url.trim() : null;
}

export function buildPaymentLinkUrl(plan: "pro" | "enterprise", userId: string, email: string): string | null {
  const base = getPaymentLinkBase(plan);
  if (!base) return null;
  const u = new URL(base);
  u.searchParams.set("client_reference_id", userId);
  u.searchParams.set("prefilled_email", email);
  return u.toString();
}

export function getBillingMode(): BillingMode {
  const mode = (process.env.BILLING_MODE || "dryrun").trim().toLowerCase();
  if (mode === "live" && (process.env.STRIPE_SECRET_KEY || getPaymentLinkBase("pro") || getPaymentLinkBase("enterprise"))) {
    return "live";
  }
  return "dryrun";
}

export function getAppUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://holdfast-xbookings.vercel.app").replace(/\/$/, "");
}

export function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  toleranceSeconds = 300,
  nowMs = Date.now(),
): { valid: boolean; reason?: string; timestamp?: number } {
  if (!signatureHeader) return { valid: false, reason: "Missing stripe-signature header" };
  if (!webhookSecret) return { valid: false, reason: "Missing STRIPE_WEBHOOK_SECRET" };

  const parts = signatureHeader.split(",").map((p) => p.trim());
  let timestampStr = "";
  const v1Sigs: string[] = [];

  for (const part of parts) {
    const [k, v] = part.split("=", 2);
    if (k === "t" && v) timestampStr = v;
    if (k === "v1" && v) v1Sigs.push(v);
  }

  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp) || timestamp <= 0 || v1Sigs.length === 0) {
    return { valid: false, reason: "Malformed stripe-signature header" };
  }

  const ageSeconds = Math.abs(Math.floor(nowMs / 1000) - timestamp);
  if (ageSeconds > toleranceSeconds) {
    return { valid: false, reason: "Webhook timestamp outside tolerance" };
  }

  const expectedHex = crypto
    .createHmac("sha256", webhookSecret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  for (const sig of v1Sigs) {
    if (!/^[0-9a-fA-F]+$/.test(sig) || sig.length !== expectedHex.length) continue;
    const actualBuf = Buffer.from(sig, "hex");
    if (crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return { valid: true, timestamp };
    }
  }

  return { valid: false, reason: "Invalid signature" };
}

export interface WebhookEventPayload {
  id: string;
  type: string;
  livemode?: boolean;
  data: {
    object: Record<string, unknown>;
  };
}

export interface WebhookStore {
  recordEventOnce(eventId: string, eventType: string, payload: unknown): Promise<boolean>;
  upsertSubscriptionFromWebhook(input: {
    userId?: string;
    stripeCustomerId?: string;
    stripeSubscriptionId?: string;
    stripePriceId?: string;
    plan?: PlanId;
    status: SubscriptionStatus;
    plantSeats?: number;
    isTest: boolean;
    currentPeriodEnd?: string | null;
    cancelAtPeriodEnd?: boolean;
  }): Promise<void>;
}

export function planFromStripePrice(priceId: string | undefined): PlanId {
  if (priceId && process.env.STRIPE_PRICE_ENTERPRISE_MONTHLY && priceId === process.env.STRIPE_PRICE_ENTERPRISE_MONTHLY) {
    return "enterprise";
  }
  if (priceId && process.env.STRIPE_PRICE_PRO_MONTHLY && priceId === process.env.STRIPE_PRICE_PRO_MONTHLY) {
    return "pro";
  }
  return "pro";
}

export async function processStripeWebhookEvent(
  event: WebhookEventPayload,
  store: WebhookStore,
): Promise<{ duplicate: boolean; handled: boolean }> {
  const inserted = await store.recordEventOnce(event.id, event.type, event);
  if (!inserted) {
    return { duplicate: true, handled: false };
  }

  const obj = event.data?.object ?? {};
  const isTest = !Boolean(event.livemode);

  if (event.type === "checkout.session.completed") {
    const metadata = (obj.metadata as Record<string, string> | undefined) ?? {};
    const userId = metadata.user_id || (obj.client_reference_id as string | undefined);
    const plan = (metadata.plan as PlanId) || "pro";
    const plantSeats = Number(metadata.plant_seats || 1);
    await store.upsertSubscriptionFromWebhook({
      userId,
      stripeCustomerId: obj.customer as string | undefined,
      stripeSubscriptionId: obj.subscription as string | undefined,
      plan,
      status: "active",
      plantSeats,
      isTest,
    });
    return { duplicate: false, handled: true };
  }

  if (
    event.type === "customer.subscription.created" ||
    event.type === "customer.subscription.updated" ||
    event.type === "customer.subscription.deleted"
  ) {
    const metadata = (obj.metadata as Record<string, string> | undefined) ?? {};
    const items = (obj.items as { data?: Array<{ price?: { id?: string }; quantity?: number }> } | undefined)?.data ?? [];
    const firstItem = items[0];
    const priceId = firstItem?.price?.id;
    const plan: PlanId =
      event.type === "customer.subscription.deleted"
        ? "free"
        : ((metadata.plan as PlanId) || planFromStripePrice(priceId));
    const status: SubscriptionStatus =
      event.type === "customer.subscription.deleted"
        ? "canceled"
        : ((obj.status as SubscriptionStatus) || "active");
    const periodEndEpoch = typeof obj.current_period_end === "number" ? obj.current_period_end : null;

    await store.upsertSubscriptionFromWebhook({
      userId: metadata.user_id,
      stripeCustomerId: obj.customer as string | undefined,
      stripeSubscriptionId: obj.id as string | undefined,
      stripePriceId: priceId,
      plan,
      status,
      plantSeats: firstItem?.quantity || Number(metadata.plant_seats || 1),
      isTest,
      currentPeriodEnd: periodEndEpoch ? new Date(periodEndEpoch * 1000).toISOString() : null,
      cancelAtPeriodEnd: Boolean(obj.cancel_at_period_end),
    });
    return { duplicate: false, handled: true };
  }

  if (event.type === "invoice.payment_failed") {
    await store.upsertSubscriptionFromWebhook({
      stripeCustomerId: obj.customer as string | undefined,
      stripeSubscriptionId: obj.subscription as string | undefined,
      status: "past_due",
      isTest,
    });
    return { duplicate: false, handled: true };
  }

  return { duplicate: false, handled: false };
}

export function createNeonWebhookStore(): WebhookStore {
  return {
    async recordEventOnce(eventId, eventType, payload) {
      const sql = getSql();
      const rows = await sql`
        INSERT INTO stripe_events (event_id, event_type, payload)
        VALUES (${eventId}, ${eventType}, ${JSON.stringify(payload)}::jsonb)
        ON CONFLICT (event_id) DO NOTHING
        RETURNING event_id
      `;
      return rows.length > 0;
    },
    async upsertSubscriptionFromWebhook(input) {
      const sql = getSql();
      let userId = input.userId;
      if (!userId && input.stripeCustomerId) {
        const u = await sql`SELECT id FROM users WHERE stripe_customer_id = ${input.stripeCustomerId} LIMIT 1`;
        if (u.length) userId = String(u[0].id);
      }
      if (!userId && input.stripeSubscriptionId) {
        const s = await sql`SELECT user_id FROM subscriptions WHERE stripe_subscription_id = ${input.stripeSubscriptionId} LIMIT 1`;
        if (s.length) userId = String(s[0].user_id);
      }
      if (!userId) return;

      const plan: PlanId = input.plan || "pro";
      const { unitAmountCents, mrrCents, seats } = computePlanMrrCents(
        input.status === "canceled" ? "free" : plan,
        input.plantSeats ?? 1,
      );

      await sql`
        INSERT INTO subscriptions (
          user_id, plan, status, billing_mode, is_test, plant_seats,
          unit_amount_cents, mrr_cents, stripe_customer_id, stripe_subscription_id,
          stripe_price_id, current_period_end, cancel_at_period_end, updated_at
        )
        VALUES (
          ${userId}, ${plan}, ${input.status}, ${input.isTest ? "dryrun" : "live"}, ${input.isTest},
          ${seats}, ${unitAmountCents}, ${mrrCents},
          ${input.stripeCustomerId ?? null}, ${input.stripeSubscriptionId ?? null},
          ${input.stripePriceId ?? null}, ${input.currentPeriodEnd ?? null},
          ${Boolean(input.cancelAtPeriodEnd)}, now()
        )
        ON CONFLICT (user_id) DO UPDATE SET
          plan = EXCLUDED.plan,
          status = EXCLUDED.status,
          billing_mode = EXCLUDED.billing_mode,
          is_test = EXCLUDED.is_test,
          plant_seats = EXCLUDED.plant_seats,
          unit_amount_cents = EXCLUDED.unit_amount_cents,
          mrr_cents = EXCLUDED.mrr_cents,
          stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, subscriptions.stripe_customer_id),
          stripe_subscription_id = COALESCE(EXCLUDED.stripe_subscription_id, subscriptions.stripe_subscription_id),
          stripe_price_id = COALESCE(EXCLUDED.stripe_price_id, subscriptions.stripe_price_id),
          current_period_end = COALESCE(EXCLUDED.current_period_end, subscriptions.current_period_end),
          cancel_at_period_end = EXCLUDED.cancel_at_period_end,
          updated_at = now()
      `;
    },
  };
}

export async function createLiveCheckoutSession(params: {
  userId: string;
  email: string;
  plan: "pro" | "enterprise";
  plantSeats: number;
  stripeCustomerId?: string | null;
}): Promise<string> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    const linkUrl = buildPaymentLinkUrl(params.plan, params.userId, params.email);
    if (linkUrl) return linkUrl;
    throw new Error("Neither STRIPE_SECRET_KEY nor STRIPE_PAYMENT_LINK_* is configured");
  }

  const priceId =
    params.plan === "enterprise"
      ? process.env.STRIPE_PRICE_ENTERPRISE_MONTHLY
      : process.env.STRIPE_PRICE_PRO_MONTHLY;
  if (!priceId) throw new Error(`Stripe price ID missing for plan ${params.plan}`);

  const stripe = new Stripe(key);
  const appUrl = getAppUrl();
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: params.stripeCustomerId || undefined,
    customer_email: params.stripeCustomerId ? undefined : params.email,
    client_reference_id: params.userId,
    line_items: [
      {
        price: priceId,
        quantity: params.plan === "pro" ? Math.max(1, params.plantSeats) : 1,
      },
    ],
    metadata: {
      user_id: params.userId,
      plan: params.plan,
      plant_seats: String(params.plan === "pro" ? Math.max(1, params.plantSeats) : 1),
    },
    subscription_data: {
      metadata: {
        user_id: params.userId,
        plan: params.plan,
        plant_seats: String(params.plan === "pro" ? Math.max(1, params.plantSeats) : 1),
      },
    },
    success_url: `${appUrl}/dashboard?checkout=success`,
    cancel_url: `${appUrl}/pricing?checkout=canceled`,
  });

  if (!session.url) throw new Error("Stripe Checkout returned no URL");
  return session.url;
}

export async function createLivePortalSession(stripeCustomerId: string): Promise<string> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY not configured");
  const stripe = new Stripe(key);
  const portal = await stripe.billingPortal.sessions.create({
    customer: stripeCustomerId,
    return_url: `${getAppUrl()}/settings`,
  });
  return portal.url;
}
