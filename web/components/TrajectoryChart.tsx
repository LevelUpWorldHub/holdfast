import type { Sample } from "@/lib/types";

type Key = "ROOM1_TEMP" | "ROOM2_TEMP" | "CHWS_TEMP" | "PLANT_KW";
export function TrajectoryChart({ baseline, proposed, k }: { baseline: Sample[]; proposed: Sample[]; k: Key }) {
  const all = [...baseline, ...proposed].map((s) => s[k]);
  const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const t0 = baseline[0]?.t ?? 0;
  const path = (d: Sample[]) => d.map((s, i) => `${i ? "L" : "M"}${((s.t - t0) / 900) * 300},${90 - ((s[k] - lo) / span) * 80}`).join(" ");
  const alarmAt = proposed.findIndex((s) => s.alarms.length > 0);
  return (
    <figure className="rounded-lg bg-slate-950 p-2">
      <figcaption className="flex justify-between text-[10px] text-slate-400"><span>{k} · next 15 min</span><span>{lo.toFixed(2)}…{hi.toFixed(2)}</span></figcaption>
      <svg viewBox="0 0 300 95" className="h-24 w-full">
        <path d={path(baseline)} fill="none" stroke="#64748b" strokeWidth="1.5" strokeDasharray="4 3" />
        <path d={path(proposed)} fill="none" stroke="#38bdf8" strokeWidth="2" />
        {alarmAt >= 0 && <circle cx={((proposed[alarmAt].t - t0) / 900) * 300} cy="10" r="4" fill="#f43f5e" />}
      </svg>
      <div className="flex gap-3 text-[10px]"><span className="text-slate-400">--- baseline</span><span className="text-sky-300">— proposed</span><span>end Δ {(proposed.at(-1)![k] - baseline.at(-1)![k]).toFixed(2)}</span></div>
    </figure>
  );
}
