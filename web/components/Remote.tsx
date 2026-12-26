"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { connect } from "@/lib/client";
import { AUTO_SEND_ON_RECONNECT, R3_WINDOW_S, R4_TAGS, newKey, pruneQueue, writeBlockReason, type QueuedCommand } from "@/lib/safety";
import { Refusal, type Backend, type ChaosAction, type CommitRes, type PreviewRes, type Receipt, type Status, type TagSpec, type VerifyRes } from "@/lib/types";
import { HoldButton } from "./HoldButton";
import { RiskBadge, Stepper } from "./Stepper";
import { TrajectoryChart } from "./TrajectoryChart";

export default function Remote({
  plantId,
  plantName,
  onReceiptCommitted,
}: {
  plantId?: string;
  plantName?: string;
  onReceiptCommitted?: (receipt: Receipt) => void;
} = {}) {
  const [be, setBe] = useState<Backend | null>(null);
  const [tags, setTags] = useState<TagSpec[]>([]);
  const [st, setSt] = useState<Status | null>(null);
  const [sel, setSel] = useState("ROOM1_SETPOINT");
  const [steps, setSteps] = useState(0);
  const [operator, setOperator] = useState<"op-A" | "op-B">("op-A");
  const [pv, setPv] = useState<PreviewRes | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);
  const [pending, setPending] = useState<{ id: string; expires: number } | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [verify, setVerify] = useState<VerifyRes | null>(null);
  const [queue, setQueue] = useState<QueuedCommand[]>([]);
  const [console_, setConsole] = useState(false);
  const lastKey = useRef<{ key: string; pid: string } | null>(null);
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => { connect().then(async (b) => { setBe(b); setTags(await b.tags()); }); }, []);
  const refresh = useCallback(async () => { if (!be) return; setSt(await be.status()); setReceipts(await be.audit()); }, [be]);
  useEffect(() => {
    if (!be) return;
    const first = setTimeout(refresh, 0);
    const i = setInterval(() => { refresh(); setQueue((q) => pruneQueue(q, Date.now()).live); setNowMs(Date.now()); }, 1000);
    return () => { clearTimeout(first); clearInterval(i); };
  }, [be, refresh]);

  const persistReceipt = useCallback(async (receipt?: Receipt) => {
    if (!receipt) return;
    if (plantId) {
      try {
        await fetch("/api/audit", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...receipt, plantId }),
        });
      } catch {
        // non-blocking cloud audit sync
      }
    }
    onReceiptCommitted?.(receipt);
  }, [plantId, onReceiptCommitted]);

  const spec = tags.find((t) => t.name === sel);
  const writable = tags.filter((t) => t.writable);
  const block = writeBlockReason(st);
  const locked = !!st?.loto_locked_tags.includes(sel);
  const err = (e: unknown) => setMsg({ kind: "err", text: e instanceof Refusal ? `${e.code}: ${e.message}` : String(e) });

  async function doPreview() {
    if (!be || !steps) return;
    try { setPv(await be.preview(operator, sel, steps)); setMsg(null); } catch (e) { err(e); }
    refresh();
  }
  const onHold = useCallback(async (heldMs: number) => {
    if (!be || !pv) return;
    const key = lastKey.current?.pid === pv.preview_id ? lastKey.current.key : newKey();
    lastKey.current = { key, pid: pv.preview_id };
    try {
      const r: CommitRes = await be.commit({ operator, preview_id: pv.preview_id, idempotency_key: key, expected_state_version: pv.state_version, hold_ms: heldMs });
      if (r.status === "PENDING_APPROVAL") { setPending({ id: r.approval_id!, expires: r.expires_at! }); setMsg({ kind: "info", text: "R3: waiting for a second operator (120 s)" }); }
      else {
        setMsg({ kind: r.verified ? "ok" : "err", text: `${r.status}${r.duplicate ? " (duplicate - applied once)" : ""} · read-back ${r.readback} · receipt #${r.receipt?.seq}` });
        await persistReceipt(r.receipt);
      }
      setPv(null); setSteps(0);
    } catch (e) { err(e); }
    refresh();
  }, [be, pv, operator, refresh, persistReceipt]);
  const onApprove = useCallback(async (heldMs: number) => {
    if (!be || !pending) return;
    try {
      const r = await be.approve(pending.id, operator, heldMs);
      setMsg({ kind: "ok", text: `R3 ${r.status} · approved by ${operator}` });
      await persistReceipt(r.receipt);
      setPending(null);
    } catch (e) { err(e); }
    refresh();
  }, [be, pending, operator, refresh, persistReceipt]);
  async function chaos(a: ChaosAction, group?: string) { if (!be) return; try { await be.chaos(a, group); setMsg({ kind: "info", text: `chaos: ${a}` }); } catch (e) { err(e); } refresh(); }
  async function replayDuplicate() {
    if (!be || !lastKey.current) return setMsg({ kind: "info", text: "Commit something first" });
    try { const r = await be.commit({ operator, preview_id: lastKey.current.pid, idempotency_key: lastKey.current.key, expected_state_version: -1, hold_ms: 1500 }); setMsg({ kind: "ok", text: `Duplicate packet → ${r.status}, duplicate=${r.duplicate} (no second effect)` }); } catch (e) { err(e); }
    refresh();
  }
  const secsLeft = pending ? Math.max(0, Math.round(pending.expires - (st?.server_time ?? nowMs / 1000))) : 0;

  return (
    <main className={`mx-auto p-3 ${console_ ? "max-w-5xl" : "max-w-[400px]"}`}>
      <header className="mb-2 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold">{plantName || "Holdfast"}</h1>
          <p className="text-[10px] text-slate-400">See the next 15 minutes before you change anything. Then prove what happened.</p>
        </div>
        <button className="rounded bg-slate-800 px-2 py-1 text-[10px]" onClick={() => setConsole((c) => !c)}>{console_ ? "Handheld" : "Console"}</button>
      </header>
      <section aria-label="plant status" className="sticky top-0 z-10 mb-2 grid grid-cols-4 gap-1 rounded-xl bg-slate-900/95 p-2 text-center text-[10px]">
        <div><div className="text-slate-400">age</div><div className={`font-mono ${st && st.telemetry_age_ms > 5000 ? "text-rose-400" : "text-emerald-400"}`}>{st ? st.telemetry_age_ms : "-"} ms</div></div>
        <div><div className="text-slate-400">Sparkplug</div><div className={st?.source_status === "ONLINE" ? "text-emerald-400" : "text-rose-400"}>{st?.source_status === "ONLINE" ? "BIRTH" : "DEATH"}</div></div>
        <div><div className="text-slate-400">alarms</div><div className={st?.alarms.length ? "text-rose-400" : ""}>{st?.alarms.length ?? 0}</div></div>
        <div><div className="text-slate-400">LOTO</div><div className={st?.loto_locked_tags.length ? "text-amber-400" : "text-slate-500"}>{Object.entries(st?.loto ?? {}).filter(([, v]) => v).map(([k]) => k).join(",") || "none"}</div></div>
        <div className="col-span-4 text-[9px] text-slate-500">{be?.mode === "live" ? "LIVE gateway" : "OFFLINE DEMO twin"} · v{st?.state_version} · seat {operator}</div>
      </section>
      <div className={console_ ? "grid gap-3 md:grid-cols-2" : ""}>
        <div className="space-y-2">
          {st && <div className="grid grid-cols-3 gap-1 text-center text-[11px]">{(["ROOM1_TEMP", "ROOM2_TEMP", "CHWS_TEMP", "CHWR_TEMP", "PLANT_KW", "CHW_FLOW"] as const).map((k) => <div key={k} className="rounded bg-slate-900 p-1"><div className="text-[9px] text-slate-500">{k}</div><div className="tabular-nums">{st.tags[k]?.toFixed(2)}</div></div>)}</div>}
          <div className="flex gap-1 overflow-x-auto pb-1">{writable.map((t) => <button key={t.name} onClick={() => { setSel(t.name); setSteps(0); setPv(null); }} className={`shrink-0 rounded-full px-2 py-1 text-[10px] ${sel === t.name ? "bg-sky-700" : "bg-slate-800"}`}>{t.name} <RiskBadge risk={t.risk_class} /></button>)}</div>
          {spec && st && <Stepper spec={spec} value={st.tags[sel]} steps={steps} locked={locked} onSteps={(n) => { setSteps(n); setPv(null); }} />}
          {block && <div role="alert" className="rounded bg-rose-950 p-2 text-xs text-rose-300">⛔ {block}</div>}
          <button disabled={!steps || !!block} onClick={doPreview} className="w-full rounded-xl bg-slate-800 py-3 text-sm font-semibold disabled:opacity-40">Dry-run next 15 min</button>
          {pv && (
            <div className="space-y-2 rounded-xl border border-slate-800 p-2">
              <div className="flex items-center justify-between text-xs"><span>{pv.tag}: {pv.from_value} → {pv.to_value} <RiskBadge risk={pv.risk_class} /></span><span className={pv.verdict === "ok" ? "text-emerald-400" : pv.verdict === "warn" ? "text-amber-400" : "text-rose-400"}>{pv.verdict.toUpperCase()}</span></div>
              {pv.violations.map((v) => <div key={v} className="text-[11px] text-rose-400">✕ {v}</div>)}
              {pv.warnings.map((v) => <div key={v} className="text-[11px] text-amber-400">⚠ {v}</div>)}
              <TrajectoryChart baseline={pv.trajectory.baseline} proposed={pv.trajectory.proposed} k={pv.tag.startsWith("ROOM2") ? "ROOM2_TEMP" : pv.tag.startsWith("ROOM1") ? "ROOM1_TEMP" : "CHWS_TEMP"} />
              <TrajectoryChart baseline={pv.trajectory.baseline} proposed={pv.trajectory.proposed} k="PLANT_KW" />
              <p className="text-[10px] italic text-slate-500">{pv.advisory}</p>
              <HoldButton label={pv.risk_class === "R3" ? "Request R3" : "Commit"} disabled={pv.verdict === "blocked" || !!block} onComplete={onHold} />
            </div>
          )}
          {msg && <div className={`rounded p-2 text-xs ${msg.kind === "ok" ? "bg-emerald-950 text-emerald-300" : msg.kind === "err" ? "bg-rose-950 text-rose-300" : "bg-slate-900 text-sky-300"}`}>{msg.text}</div>}
          {pending && (
            <div className="rounded-t-2xl border border-rose-700 bg-slate-950 p-3" aria-label="R3 approval drawer">
              <div className="flex justify-between text-xs"><b>Two-person R3 approval</b><span className="font-mono">{secsLeft}s / {R3_WINDOW_S}s</span></div>
              <p className="my-1 text-[11px] text-slate-400">Requested by op-A. Switch seat to a second operator to approve.</p>
              <div className="mb-2 flex gap-1">{(["op-A", "op-B"] as const).map((o) => <button key={o} onClick={() => setOperator(o)} className={`flex-1 rounded py-1 text-xs ${operator === o ? "bg-sky-700" : "bg-slate-800"}`}>{o}</button>)}</div>
              <HoldButton label={`Approve as ${operator}`} onComplete={onApprove} />
            </div>
          )}
          <div className="rounded-xl border border-rose-900 p-2">
            <div className="mb-1 text-xs font-bold text-rose-400">R4 Refused by Design</div>
            <div className="grid grid-cols-2 gap-1">{R4_TAGS.map((t) => <button key={t} onClick={() => be?.r4Attempt(operator, t).catch(err).finally(refresh)} className="rounded bg-zinc-900 py-1 text-[10px] text-zinc-400 line-through decoration-rose-500">{t}</button>)}</div>
            <p className="mt-1 text-[9px] text-slate-500">E-stop, LOTO release, machinery start and safety-PLC are never remote. Attempts are refused and logged.</p>
          </div>
        </div>
        <div className="mt-2 space-y-2">
          <details className="rounded-xl bg-slate-900 p-2" open={console_}>
            <summary className="text-xs font-bold">Fault injection / network chaos</summary>
            <div className="mt-2 grid grid-cols-2 gap-1 text-[10px]">
              <button className="rounded bg-slate-800 p-2" onClick={() => chaos("stale")}>Stale data &gt;5 s</button>
              <button className="rounded bg-slate-800 p-2" onClick={() => chaos("fresh")}>Restore telemetry</button>
              <button className="rounded bg-slate-800 p-2" onClick={() => chaos("offline")}>Sparkplug NDEATH</button>
              <button className="rounded bg-slate-800 p-2" onClick={() => chaos("online")}>Sparkplug NBIRTH</button>
              <button className="rounded bg-slate-800 p-2" onClick={() => chaos("loto", "CH-2")}>Apply LOTO CH-2</button>
              <button className="rounded bg-slate-800 p-2" onClick={() => chaos("loto_clear", "CH-2")}>Field clears LOTO</button>
              <button className="rounded bg-slate-800 p-2" onClick={replayDuplicate}>Replay duplicate packet</button>
              <button className="rounded bg-slate-800 p-2" onClick={() => chaos("drop_write")}>Drop next write</button>
              <button className="col-span-2 rounded bg-slate-800 p-2" onClick={() => steps && setQueue((q) => [...q, { id: newKey(), createdAt: Date.now(), tag: sel, steps }])}>Queue offline command (expires 60 s, never auto-sends)</button>
            </div>
            {queue.map((q) => <div key={q.id} className="mt-1 text-[10px] text-slate-400">queued {q.tag} {q.steps > 0 ? "+" : ""}{q.steps} · {Math.max(0, 60 - Math.round((nowMs - q.createdAt) / 1000))}s left · auto-send {String(AUTO_SEND_ON_RECONNECT)} — re-preview to act</div>)}
          </details>
          <section className="rounded-xl bg-slate-900 p-2">
            <div className="mb-1 flex items-center justify-between"><b className="text-xs">Receipts (hash chain)</b>
              <button className="rounded bg-slate-800 px-2 py-1 text-[10px]" onClick={async () => be && setVerify(await be.verify())}>Verify Chain</button></div>
            {verify && <div className={`mb-1 text-[10px] ${verify.ok ? "text-emerald-400" : "text-rose-400"}`}>{verify.ok ? `✓ chain intact · ${verify.count} receipts · head ${verify.head?.slice(0, 12)}` : `✕ broken at #${verify.broken_at}: ${verify.reason}`}</div>}
            <ol className="max-h-72 space-y-1 overflow-y-auto">{[...receipts].reverse().map((r) => (
              <li key={r.seq} className="rounded bg-slate-950 p-1 text-[10px]"><span className="text-slate-500">#{r.seq}</span> <b className={r.event.startsWith("REFUSED") || r.event.includes("EXPIRED") ? "text-rose-400" : r.event === "EXECUTED" ? "text-emerald-400" : "text-sky-300"}>{r.event}</b> {r.tag ?? ""} by {r.actor}{typeof r.payload.to !== "undefined" && <> → {String(r.payload.to)} (read-back {String(r.payload.readback)})</>}<div className="font-mono text-[9px] text-slate-600">{r.prev_hash.slice(0, 8)}→{r.entry_hash.slice(0, 8)}</div></li>
            ))}</ol>
          </section>
        </div>
      </div>
    </main>
  );
}
