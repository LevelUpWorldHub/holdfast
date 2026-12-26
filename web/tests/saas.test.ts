import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword, hashSessionToken, isAdminEmail } from "../lib/auth";
import { computeMrrMetrics, computePlanMrrCents, getEntitlements } from "../lib/plans";
import {
  buildPaymentLinkUrl,
  processStripeWebhookEvent,
  verifyStripeSignature,
  type WebhookEventPayload,
  type WebhookStore,
} from "../lib/billing";

describe("auth utilities", () => {
  it("hashes and verifies passwords with scrypt + timingSafeEqual", () => {
    const hash = hashPassword("correct-horse-battery-staple");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("correct-horse-battery-staple", hash)).toBe(true);
    expect(verifyPassword("wrong-password", hash)).toBe(false);
    expect(verifyPassword("anything", "not-a-valid-hash")).toBe(false);
  });

  it("hashes session tokens deterministically and detects ADMIN_EMAILS", () => {
    const h1 = hashSessionToken("tok_abc");
    const h2 = hashSessionToken("tok_abc");
    const h3 = hashSessionToken("tok_xyz");
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);

    const prev = process.env.ADMIN_EMAILS;
    process.env.ADMIN_EMAILS = "boss@levelup.io, Mark@Example.com";
    expect(isAdminEmail("mark@example.com")).toBe(true);
    expect(isAdminEmail("BOSS@levelup.io")).toBe(true);
    expect(isAdminEmail("operator@plant.com")).toBe(false);
    process.env.ADMIN_EMAILS = prev;
  });
});

describe("entitlement gating", () => {
  it("grants free tier limits by default and when canceled or past_due", () => {
    const free = getEntitlements({ plan: "free", status: "active", plant_seats: 1 });
    expect(free.effectivePlan).toBe("free");
    expect(free.maxPlants).toBe(1);
    expect(free.liveGateway).toBe(false);

    const canceledPro = getEntitlements({ plan: "pro", status: "canceled", plant_seats: 5 });
    expect(canceledPro.effectivePlan).toBe("free");
    expect(canceledPro.maxPlants).toBe(1);
    expect(canceledPro.liveGateway).toBe(false);

    const pastDueEnt = getEntitlements({ plan: "enterprise", status: "past_due", plant_seats: 1 });
    expect(pastDueEnt.effectivePlan).toBe("free");
    expect(pastDueEnt.liveGateway).toBe(false);
  });

  it("grants Pro per-plant seats and Enterprise unlimited plants when active", () => {
    const pro = getEntitlements({ plan: "pro", status: "active", plant_seats: 4 });
    expect(pro.effectivePlan).toBe("pro");
    expect(pro.isPaidActive).toBe(true);
    expect(pro.maxPlants).toBe(4);
    expect(pro.liveGateway).toBe(true);
    expect(pro.r3DualOperator).toBe(true);
    expect(pro.complianceExport).toBe(false);

    const ent = getEntitlements({ plan: "enterprise", status: "trialing", plant_seats: 1 });
    expect(ent.effectivePlan).toBe("enterprise");
    expect(ent.maxPlants).toBe(Infinity);
    expect(ent.complianceExport).toBe(true);
  });
});

describe("Stripe webhook signature & idempotency", () => {
  const secret = "whsec_test_holdfast_123456";

  function sign(body: string, ts: number, sec = secret): string {
    const sig = crypto.createHmac("sha256", sec).update(`${ts}.${body}`, "utf8").digest("hex");
    return `t=${ts},v1=${sig}`;
  }

  it("verifies valid Stripe signatures and rejects invalid or stale ones", () => {
    const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
    const nowMs = 1_700_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);

    expect(verifyStripeSignature(body, sign(body, nowSec), secret, 300, nowMs).valid).toBe(true);
    expect(verifyStripeSignature(body, sign(body, nowSec, "wrong_secret"), secret, 300, nowMs).valid).toBe(false);
    expect(verifyStripeSignature(body, sign(body, nowSec - 600), secret, 300, nowMs).valid).toBe(false);
    expect(verifyStripeSignature(body, null, secret, 300, nowMs).valid).toBe(false);
  });

  it("enforces idempotency via stripe_events and updates subscriptions on first delivery only", async () => {
    const seen = new Set<string>();
    const updates: Array<Record<string, unknown>> = [];
    const store: WebhookStore = {
      async recordEventOnce(eventId) {
        if (seen.has(eventId)) return false;
        seen.add(eventId);
        return true;
      },
      async upsertSubscriptionFromWebhook(input) {
        updates.push(input as unknown as Record<string, unknown>);
      },
    };

    const evt: WebhookEventPayload = {
      id: "evt_checkout_001",
      type: "checkout.session.completed",
      livemode: true,
      data: {
        object: {
          customer: "cus_123",
          subscription: "sub_123",
          client_reference_id: "user-uuid-1",
          metadata: { plan: "pro", plant_seats: "3" },
        },
      },
    };

    const first = await processStripeWebhookEvent(evt, store);
    expect(first).toEqual({ duplicate: false, handled: true });
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ userId: "user-uuid-1", plan: "pro", plantSeats: 3, isTest: false, status: "active" });

    // Replay same event -> duplicate, no second update
    const second = await processStripeWebhookEvent(evt, store);
    expect(second).toEqual({ duplicate: true, handled: false });
    expect(updates).toHaveLength(1);
  });

  it("appends client_reference_id and prefilled_email to Stripe Payment Links", () => {
    const prev = process.env.STRIPE_PAYMENT_LINK_PRO;
    process.env.STRIPE_PAYMENT_LINK_PRO = "https://buy.stripe.com/7sYaEY9BBdY16In3g024005";
    const url = buildPaymentLinkUrl("pro", "usr_42", "op@plant.io");
    expect(url).toBe("https://buy.stripe.com/7sYaEY9BBdY16In3g024005?client_reference_id=usr_42&prefilled_email=op%40plant.io");
    process.env.STRIPE_PAYMENT_LINK_PRO = prev;
  });
});

describe("admin MRR math", () => {
  it("computes total, live, and test MRR accurately from DB subscription rows", () => {
    expect(computePlanMrrCents("pro", 3)).toEqual({ unitAmountCents: 4900, mrrCents: 14700, seats: 3 });
    expect(computePlanMrrCents("enterprise", 1)).toEqual({ unitAmountCents: 29900, mrrCents: 29900, seats: 1 });

    const mrr = computeMrrMetrics([
      { plan: "free", status: "active", billing_mode: "dryrun", is_test: true, plant_seats: 1, mrr_cents: 0 },
      { plan: "pro", status: "active", billing_mode: "live", is_test: false, plant_seats: 2, mrr_cents: 9800 },
      { plan: "enterprise", status: "active", billing_mode: "dryrun", is_test: true, plant_seats: 1, mrr_cents: 29900 },
      { plan: "pro", status: "canceled", billing_mode: "live", is_test: false, plant_seats: 5, mrr_cents: 24500 },
    ]);

    expect(mrr.totalMrrCents).toBe(39700);
    expect(mrr.liveMrrCents).toBe(9800);
    expect(mrr.testMrrCents).toBe(29900);
    expect(mrr.activePaidSubscribers).toBe(2);
    expect(mrr.activeLiveSubscribers).toBe(1);
    expect(mrr.activeTestSubscribers).toBe(1);
    expect(mrr.byPlan).toEqual({ free: 2, pro: 1, enterprise: 1 });
  });
});
