import { NextResponse } from "next/server";
import { createNeonWebhookStore, processStripeWebhookEvent, verifyStripeSignature, type WebhookEventPayload } from "@/lib/billing";

export async function POST(req: Request) {
  const rawBody = await req.text();
  const sigHeader = req.headers.get("stripe-signature");
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || "";

  const verified = verifyStripeSignature(rawBody, sigHeader, webhookSecret);
  if (!verified.valid) {
    return NextResponse.json({ error: verified.reason || "Invalid signature" }, { status: 400 });
  }

  let event: WebhookEventPayload;
  try {
    event = JSON.parse(rawBody) as WebhookEventPayload;
    if (!event.id || !event.type) {
      return NextResponse.json({ error: "Missing event id or type" }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: "Malformed JSON payload" }, { status: 400 });
  }

  try {
    const store = createNeonWebhookStore();
    const result = await processStripeWebhookEvent(event, store);
    return NextResponse.json({ received: true, ...result });
  } catch (e) {
    console.error("webhook processing error:", e);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
