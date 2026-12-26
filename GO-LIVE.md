# Holdfast Billing Go-Live Guide

Holdfast is wired to Stripe account **LevelUpWorld-os** (`acct_1UkzaCIxzH5a4lI3`, live mode).

## Live Stripe Objects Already Created & Wired

| Tier | Product ID | Recurring Monthly Price ID | Payment Link ID | Payment Link URL |
|---|---|---|---|---|
| **Holdfast Pro** ($49/mo per plant) | `prod_VsnN3HC5BBtfsh` | `price_1Ur1n1IxzH5a4lI3Sy5WzSN7` | `plink_1Ur1n5IxzH5a4lI3utDo91F1` | https://buy.stripe.com/7sYaEY9BBdY16In3g024005 |
| **Holdfast Enterprise** ($299/mo unlimited) | `prod_VsnNZrB8pSMUuX` | `price_1Ur1n1IxzH5a4lI3pRzEWU0P` | `plink_1Ur1n5IxzH5a4lI315jDDctP` | https://buy.stripe.com/aFafZifZZf25eaP2bW24006 |

These price IDs and payment link URLs are already configured on Vercel project `holdfast` (`xbookings` team).

## Why `BILLING_MODE` Defaults to `dryrun` Right Now

Because the Stripe OAuth connector cannot mint an API secret key (`sk_live_...`) or webhook signing secret (`whsec_...`), Holdfast ships with `BILLING_MODE=dryrun` so simulated checkouts activate test subscriptions end-to-end in Neon without charging a card or leaving paid users un-provisioned due to an unverified webhook.

## Remaining Steps to Flip Live Billing On (3 Minutes)

1. **Create a Stripe Webhook Endpoint** in Stripe Dashboard (`LevelUpWorld-os` / `acct_1UkzaCIxzH5a4lI3`, Live mode):
   - URL: `https://holdfast-xbookings.vercel.app/api/billing/webhook`
   - Events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`
   - Copy the signing secret (`whsec_...`).
2. **Copy a Live API Key** (`sk_live_...` or restricted key with Checkout Sessions, Billing Portal, Customers, and Subscriptions) from Stripe Dashboard → Developers → API keys.
3. **Activate Stripe Customer Portal** in Stripe Dashboard → Settings → Billing → Customer Portal.
4. **Add 2 Secrets & Flip 1 Flag on Vercel** (project `holdfast`, team `xbookings`):
   - `STRIPE_SECRET_KEY` = `sk_live_...`
   - `STRIPE_WEBHOOK_SECRET` = `whsec_...`
   - `BILLING_MODE` = `live`
5. **Redeploy Production** on Vercel and verify `GET /api/health` returns `"billingMode": "live"`.
