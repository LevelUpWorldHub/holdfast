"use client";
import type { TagSpec } from "@/lib/types";
import { nextSteps, targetValue } from "@/lib/safety";

const RISK: Record<string, string> = { R0: "bg-slate-600", R1: "bg-emerald-600", R2: "bg-amber-500 text-black", R3: "bg-rose-600", R4: "bg-zinc-900 border border-rose-500" };
export function RiskBadge({ risk }: { risk: string }) {
  return <span data-risk={risk} className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${RISK[risk] ?? ""}`}>{risk}</span>;
}

/** Stepper-only control: - / + buttons. There is deliberately no <input> for values. */
export function Stepper({ spec, value, steps, locked, onSteps }: { spec: TagSpec; value: number; steps: number; locked: boolean; onSteps: (n: number) => void }) {
  const target = targetValue(value, steps, spec.step_size ?? 1);
  return (
    <div className="flex items-center gap-2 rounded-xl bg-slate-900 p-2" data-testid={`stepper-${spec.name}`}>
      <button type="button" aria-label={`decrease ${spec.label}`} disabled={locked} onClick={() => onSteps(nextSteps(steps, -1))} className="h-14 w-14 rounded-full bg-slate-800 text-3xl font-bold active:bg-slate-700 disabled:opacity-30">-</button>
      <div className="flex-1 text-center">
        <div className="flex items-center justify-center gap-1 text-xs text-slate-400"><RiskBadge risk={spec.risk_class} /> {spec.label} {locked && <span className="text-rose-400">LOTO</span>}</div>
        <div className="text-2xl font-semibold tabular-nums">{value}{steps !== 0 && <span className="text-sky-300"> → {target}</span>} <span className="text-xs text-slate-500">{spec.unit}</span></div>
        <div className="text-[10px] text-slate-500">step {spec.step_size} · {spec.min_val}…{spec.max_val} · ≤{spec.max_rate_per_min}/min</div>
      </div>
      <button type="button" aria-label={`increase ${spec.label}`} disabled={locked} onClick={() => onSteps(nextSteps(steps, 1))} className="h-14 w-14 rounded-full bg-slate-800 text-3xl font-bold active:bg-slate-700 disabled:opacity-30">+</button>
    </div>
  );
}
