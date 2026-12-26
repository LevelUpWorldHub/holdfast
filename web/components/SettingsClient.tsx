"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

export function SettingsClient({
  email,
  initialName,
  initialOrgName,
  role,
  plan,
  status,
  isTest,
  billingMode,
  plantSeats,
  mrrCents,
}: {
  email: string;
  initialName: string;
  initialOrgName: string;
  role: string;
  plan: string;
  status: string;
  isTest: boolean;
  billingMode: "dryrun" | "live";
  plantSeats: number;
  mrrCents: number;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [orgName, setOrgName] = useState(initialOrgName);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/account", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, orgName }),
      });
      if (res.ok) {
        setMsg("Profile saved.");
        router.refresh();
      } else {
        setMsg("Failed to save profile.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function cancelDryRun() {
    setBusy(true);
    try {
      const res = await fetch("/api/billing/cancel", { method: "POST" });
      if (res.ok) {
        setMsg("Simulated subscription downgraded to Free.");
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function openPortal() {
    const res = await fetch("/api/billing/portal", { method: "POST" });
    const data = await res.json();
    if (data.message) setMsg(data.message);
    if (data.url && data.mode === "live") {
      window.location.href = data.url;
    }
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <form onSubmit={saveProfile} className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <h2 className="text-lg font-semibold text-white">Account Profile</h2>
        {msg && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            {msg}
          </div>
        )}
        <div>
          <label className="block text-xs text-slate-400">Email</label>
          <input
            type="email"
            disabled
            value={email}
            className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-400"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">Display Name</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300">Organization Name</label>
          <input
            type="text"
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>
        <div className="text-xs text-slate-400">
          Role: <span className="font-mono text-slate-200">{role}</span>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
        >
          {busy ? "Saving..." : "Save Changes"}
        </button>
      </form>

      <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Subscription & Billing</h2>
          {(isTest || billingMode === "dryrun") && (
            <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 font-mono text-xs text-amber-300">
              TEST / DRY-RUN
            </span>
          )}
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-400">Current Plan</span>
            <span className="font-semibold capitalize text-white">{plan}</span>
          </div>
          <div className="mt-2 flex justify-between">
            <span className="text-slate-400">Status</span>
            <span className="font-mono text-emerald-300">{status}</span>
          </div>
          <div className="mt-2 flex justify-between">
            <span className="text-slate-400">Plant Seats</span>
            <span className="font-mono text-white">{plan === "enterprise" ? "Unlimited" : plantSeats}</span>
          </div>
          <div className="mt-2 flex justify-between">
            <span className="text-slate-400">Monthly Rate</span>
            <span className="font-mono text-white">${(mrrCents / 100).toFixed(2)}/mo</span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href="/pricing"
            className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Upgrade / Change Plan
          </Link>
          <button
            onClick={openPortal}
            className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
          >
            Open Billing Portal
          </button>
          {billingMode === "dryrun" && plan !== "free" && (
            <button
              onClick={cancelDryRun}
              disabled={busy}
              className="rounded-lg border border-rose-800 px-4 py-2 text-xs font-medium text-rose-300 hover:bg-rose-950/40"
            >
              Cancel Test Subscription
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
