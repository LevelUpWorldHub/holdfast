"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Remote from "./Remote";

interface PlantRow {
  id: string;
  name: string;
  location: string;
  gateway_url: string | null;
  status: string;
  safety_tier: string;
  created_at: string;
}

interface AuditRow {
  id: number;
  seq: number;
  plant_id: string | null;
  event: string;
  actor: string;
  tag: string | null;
  content_hash: string;
  prev_hash: string;
  entry_hash: string;
  created_at: string;
}

interface UsageEventRow {
  id: number;
  event_type: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export function DashboardClient({
  initialPlants,
  initialAudit,
  initialUsageCounts,
  initialUsageEvents,
  plan,
  status,
  isTest,
  billingMode,
  plantSeats,
  mrrCents,
  maxPlants,
  liveGateway,
  checkoutBanner,
}: {
  initialPlants: PlantRow[];
  initialAudit: AuditRow[];
  initialUsageCounts: Array<{ event_type: string; count: number }>;
  initialUsageEvents: UsageEventRow[];
  plan: string;
  status: string;
  isTest: boolean;
  billingMode: "dryrun" | "live";
  plantSeats: number;
  mrrCents: number;
  maxPlants: number | null;
  liveGateway: boolean;
  checkoutBanner?: string | null;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"remote" | "plants" | "audit" | "usage">("remote");
  const [plants, setPlants] = useState<PlantRow[]>(initialPlants);
  const [selectedPlantId, setSelectedPlantId] = useState<string>(initialPlants[0]?.id || "");
  const [audit, setAudit] = useState<AuditRow[]>(initialAudit);
  const [plantName, setPlantName] = useState("");
  const [plantLocation, setPlantLocation] = useState("");
  const [gatewayUrl, setGatewayUrl] = useState("");
  const [plantErr, setPlantErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedPlant = plants.find((p) => p.id === selectedPlantId) || plants[0];

  async function refreshAudit() {
    const res = await fetch("/api/audit?limit=50");
    if (res.ok) {
      const data = await res.json();
      setAudit(data.receipts || []);
    }
  }

  async function addPlant(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setPlantErr(null);
    try {
      const res = await fetch("/api/plants", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: plantName,
          location: plantLocation,
          gatewayUrl: gatewayUrl || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPlantErr(data.error || "Failed to add plant.");
        return;
      }
      setPlants((prev) => [...prev, data.plant]);
      setSelectedPlantId(data.plant.id);
      setPlantName("");
      setPlantLocation("");
      setGatewayUrl("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function deletePlant(id: string) {
    const res = await fetch(`/api/plants/${id}`, { method: "DELETE" });
    if (res.ok) {
      setPlants((prev) => prev.filter((p) => p.id !== id));
      router.refresh();
    }
  }

  async function openPortal() {
    const res = await fetch("/api/billing/portal", { method: "POST" });
    const data = await res.json();
    if (data.url) {
      router.push(data.url);
    }
  }

  return (
    <div className="space-y-6">
      {checkoutBanner && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {checkoutBanner}
        </div>
      )}

      {/* Plan & Billing Status Strip */}
      <div className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-5 md:grid-cols-4">
        <div>
          <div className="text-xs uppercase tracking-wider text-slate-400">Active Plan</div>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-xl font-bold capitalize text-white">{plan}</span>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
              {status}
            </span>
            {(isTest || billingMode === "dryrun") && (
              <span className="rounded-full bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                TEST
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            ${(mrrCents / 100).toFixed(0)}/mo · {plan === "pro" ? `${plantSeats} seat(s)` : plan === "enterprise" ? "Unlimited plants" : "Sandbox tier"}
          </div>
        </div>

        <div>
          <div className="text-xs uppercase tracking-wider text-slate-400">Plants Provisioned</div>
          <div className="mt-1 text-xl font-bold text-white">
            {plants.length} / {maxPlants === null ? "∞" : maxPlants}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Live gateway: {liveGateway ? "Enabled" : "Locked (Pro+)"}
          </div>
        </div>

        <div>
          <div className="text-xs uppercase tracking-wider text-slate-400">Cloud Audit Receipts</div>
          <div className="mt-1 text-xl font-bold text-white">{audit.length}</div>
          <div className="mt-1 text-xs text-slate-400">SHA-256 hash-chained in Neon</div>
        </div>

        <div className="flex flex-col justify-center gap-2">
          <Link
            href="/pricing"
            className="rounded-lg bg-emerald-500 px-3 py-2 text-center text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            {plan === "free" ? "Upgrade Plan" : "Change Plan / Seats"}
          </Link>
          <button
            onClick={openPortal}
            className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500"
          >
            {billingMode === "dryrun" ? "Billing Settings (Test Mode)" : "Stripe Customer Portal"}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            ["remote", "Live Remote"],
            ["plants", `Plants (${plants.length})`],
            ["audit", `Audit History (${audit.length})`],
            ["usage", "Usage & Events"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
              tab === id
                ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === "remote" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/40 px-4 py-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-medium text-slate-400">Active Plant:</span>
              <select
                value={selectedPlant?.id || ""}
                onChange={(e) => setSelectedPlantId(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
              >
                {plants.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.safety_tier})
                  </option>
                ))}
              </select>
            </div>
            <span className="text-xs text-slate-400">
              Committed receipts automatically sync to your Neon audit log.
            </span>
          </div>
          <Remote
            plantId={selectedPlant?.id}
            plantName={selectedPlant?.name || "Holdfast"}
            onReceiptCommitted={() => {
              void refreshAudit();
            }}
          />
        </div>
      )}

      {tab === "plants" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            {plants.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/40 p-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-white">{p.name}</h3>
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                      {p.status}
                    </span>
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                      {p.safety_tier}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">{p.location || "No location specified"}</p>
                  {p.gateway_url && (
                    <p className="mt-1 font-mono text-[11px] text-cyan-400">Gateway: {p.gateway_url}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setSelectedPlantId(p.id);
                      setTab("remote");
                    }}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    Open Remote
                  </button>
                  {plants.length > 1 && (
                    <button
                      onClick={() => deletePlant(p.id)}
                      className="rounded-lg border border-rose-900/60 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-950/50"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={addPlant} className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-4 h-fit">
            <h3 className="font-semibold text-white">Add a Plant</h3>
            {plantErr && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                {plantErr}
              </div>
            )}
            <div>
              <label className="block text-xs text-slate-300">Plant Name</label>
              <input
                type="text"
                required
                value={plantName}
                onChange={(e) => setPlantName(e.target.value)}
                placeholder="North Ammonia Chiller #2"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300">Location / Facility</label>
              <input
                type="text"
                value={plantLocation}
                onChange={(e) => setPlantLocation(e.target.value)}
                placeholder="Portland, OR · Dock B"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300">
                Gateway URL {!liveGateway && <span className="text-amber-400">(Pro+ required)</span>}
              </label>
              <input
                type="url"
                disabled={!liveGateway}
                value={gatewayUrl}
                onChange={(e) => setGatewayUrl(e.target.value)}
                placeholder="https://gateway.facility.internal"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white disabled:opacity-40"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-emerald-500 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
            >
              {busy ? "Adding..." : "Add Plant"}
            </button>
          </form>
        </div>
      )}

      {tab === "audit" && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-semibold text-white">Persisted Hash-Chained Audit Log</h3>
            <button
              onClick={refreshAudit}
              className="rounded-md bg-slate-800 px-3 py-1 text-xs text-slate-200 hover:bg-slate-700"
            >
              Refresh
            </button>
          </div>
          {audit.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">
              No cloud audit receipts yet. Run a dry-run and hold-to-commit on the Live Remote tab to record one.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 pr-3">Seq</th>
                    <th className="py-2 pr-3">Event</th>
                    <th className="py-2 pr-3">Tag</th>
                    <th className="py-2 pr-3">Actor</th>
                    <th className="py-2 pr-3">Hash Chain</th>
                    <th className="py-2">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {audit.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3 font-mono text-slate-400">#{r.seq}</td>
                      <td className="py-2 pr-3 font-semibold text-emerald-300">{r.event}</td>
                      <td className="py-2 pr-3 font-mono text-slate-200">{r.tag || "-"}</td>
                      <td className="py-2 pr-3 text-slate-300">{r.actor}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-400">
                        {r.prev_hash.slice(0, 8)} → {r.entry_hash.slice(0, 8)}
                      </td>
                      <td className="py-2 text-slate-400">{new Date(r.created_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "usage" && (
        <div className="grid gap-6 md:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <h3 className="font-semibold text-white">Event Summary</h3>
            <div className="mt-3 space-y-2">
              {initialUsageCounts.map((c) => (
                <div key={c.event_type} className="flex items-center justify-between text-xs">
                  <span className="font-mono text-slate-300">{c.event_type}</span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-emerald-300">{c.count}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 md:col-span-2">
            <h3 className="font-semibold text-white">Recent Usage Events</h3>
            <div className="mt-3 space-y-2">
              {initialUsageEvents.map((ev) => (
                <div key={ev.id} className="flex items-center justify-between rounded-lg bg-slate-950/70 px-3 py-2 text-xs">
                  <div>
                    <span className="font-mono font-medium text-cyan-300">{ev.event_type}</span>
                    <span className="ml-2 text-slate-500">{JSON.stringify(ev.metadata)}</span>
                  </div>
                  <span className="text-slate-500">{new Date(ev.created_at).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
