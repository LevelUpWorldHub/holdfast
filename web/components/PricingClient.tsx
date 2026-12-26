"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { PLANS, type PlanId } from "@/lib/plans";

export function PricingClient({
  isSignedIn,
  currentPlan,
  billingMode,
}: {
  isSignedIn: boolean;
  currentPlan: PlanId | null;
  billingMode: "dryrun" | "live";
}) {
  const router = useRouter();
  const [seats, setSeats] = useState(2);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function startCheckout(plan: "pro" | "enterprise") {
    if (!isSignedIn) {
      router.push(`/signup?next=/pricing&plan=${plan}`);
      return;
    }
    setBusyPlan(plan);
    setError(null);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan, plantSeats: plan === "pro" ? seats : 1 }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Checkout failed.");
        return;
      }
      if (data.url) {
        router.push(data.url);
        router.refresh();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyPlan(null);
    }
  }

  return (
    <div>
      {billingMode === "dryrun" && (
        <div className="mb-8 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <strong>Dry-Run Test Billing Active:</strong> Subscriptions are simulated in Neon and labeled{" "}
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-xs">TEST</span>. No real credit card
          charges occur until live Stripe keys are configured.
        </div>
      )}

      {error && (
        <div className="mb-6 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-3">
        {/* Free */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/40 p-6">
          <div>
            <h2 className="text-xl font-semibold text-white">{PLANS.free.name}</h2>
            <div className="mt-3 flex items-baseline gap-1">
              <span className="text-4xl font-bold text-white">$0</span>
              <span className="text-sm text-slate-400">/mo</span>
            </div>
            <p className="mt-2 text-sm text-slate-400">{PLANS.free.tagline}</p>
            <ul className="mt-6 space-y-2.5 text-sm text-slate-300">
              {PLANS.free.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <span className="text-emerald-400">✓</span>
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>
          <button
            onClick={() => router.push(isSignedIn ? "/dashboard" : "/signup")}
            className="mt-8 w-full rounded-lg border border-slate-700 py-2.5 text-sm font-semibold text-slate-200 hover:border-slate-500 hover:text-white"
          >
            {currentPlan === "free" ? "Current Plan" : isSignedIn ? "Go to Dashboard" : "Start Free"}
          </button>
        </div>

        {/* Pro */}
        <div className="flex flex-col justify-between rounded-xl border border-emerald-500/50 bg-emerald-950/15 p-6 shadow-lg shadow-emerald-950/20">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold text-white">{PLANS.pro.name}</h2>
              <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                Per Plant
              </span>
            </div>
            <div className="mt-3 flex items-baseline gap-1">
              <span className="text-4xl font-bold text-white">$49</span>
              <span className="text-sm text-slate-400">/mo per plant</span>
            </div>
            <p className="mt-2 text-sm text-slate-400">{PLANS.pro.tagline}</p>

            <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <label className="flex items-center justify-between text-xs text-slate-300">
                <span>Plant seats</span>
                <span className="font-mono font-semibold text-emerald-300">
                  {seats} {seats === 1 ? "plant" : "plants"} · ${seats * 49}/mo
                </span>
              </label>
              <input
                type="range"
                min={1}
                max={10}
                value={seats}
                onChange={(e) => setSeats(Number(e.target.value))}
                className="mt-2 w-full accent-emerald-500"
              />
            </div>

            <ul className="mt-5 space-y-2.5 text-sm text-slate-300">
              {PLANS.pro.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <span className="text-emerald-400">✓</span>
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>
          <button
            onClick={() => startCheckout("pro")}
            disabled={busyPlan !== null}
            className="mt-8 w-full rounded-lg bg-emerald-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
          >
            {busyPlan === "pro"
              ? "Processing..."
              : billingMode === "dryrun"
                ? `Simulate Pro (${seats} ${seats === 1 ? "plant" : "plants"} · $${seats * 49}/mo)`
                : `Subscribe to Pro ($${seats * 49}/mo)`}
          </button>
        </div>

        {/* Enterprise */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/40 p-6">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold text-white">{PLANS.enterprise.name}</h2>
              <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-xs font-medium text-cyan-300">
                Unlimited
              </span>
            </div>
            <div className="mt-3 flex items-baseline gap-1">
              <span className="text-4xl font-bold text-white">$299</span>
              <span className="text-sm text-slate-400">/mo flat</span>
            </div>
            <p className="mt-2 text-sm text-slate-400">{PLANS.enterprise.tagline}</p>
            <ul className="mt-6 space-y-2.5 text-sm text-slate-300">
              {PLANS.enterprise.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <span className="text-cyan-400">✓</span>
                  <span>{f}</span>
                </li>
              ))}
            </ul>
          </div>
          <button
            onClick={() => startCheckout("enterprise")}
            disabled={busyPlan !== null}
            className="mt-8 w-full rounded-lg bg-cyan-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
          >
            {busyPlan === "enterprise"
              ? "Processing..."
              : billingMode === "dryrun"
                ? "Simulate Enterprise ($299/mo)"
                : "Subscribe to Enterprise ($299/mo)"}
          </button>
        </div>
      </div>
    </div>
  );
}
