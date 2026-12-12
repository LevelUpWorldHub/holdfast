"use client";
import { useEffect, useRef, useState } from "react";
import { HOLD_MS, holdProgress } from "@/lib/safety";

/** True press-and-hold: fires only after 1.5 s of continuous press; release early cancels. */
export function HoldButton({ label, disabled, onComplete }: { label: string; disabled?: boolean; onComplete: (heldMs: number) => void }) {
  const [start, setStart] = useState<number | null>(null);
  const [p, setP] = useState(0);
  const fired = useRef(false);
  useEffect(() => {
    if (start === null) return;
    let raf = 0;
    const loop = () => {
      const h = holdProgress(start, performance.now());
      setP(h.progress);
      if (h.complete && !fired.current) { fired.current = true; setStart(null); setP(0); onComplete(Math.round(h.heldMs)); return; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [start, onComplete]);
  const down = () => { if (disabled) return; fired.current = false; setStart(performance.now()); };
  const up = () => { setStart(null); setP(0); };
  const C = 2 * Math.PI * 34;
  return (
    <button type="button" disabled={disabled} onPointerDown={down} onPointerUp={up} onPointerLeave={up} onPointerCancel={up}
      className="relative mx-auto flex h-24 w-24 select-none items-center justify-center rounded-full bg-sky-700 text-xs font-bold touch-none disabled:bg-slate-800 disabled:text-slate-500" aria-label={`${label} (hold ${HOLD_MS / 1000}s)`}>
      <svg className="absolute inset-0 -rotate-90" viewBox="0 0 76 76"><circle cx="38" cy="38" r="34" fill="none" stroke="#0f172a" strokeWidth="5" /><circle cx="38" cy="38" r="34" fill="none" stroke="#38bdf8" strokeWidth="5" strokeDasharray={C} strokeDashoffset={C * (1 - p)} /></svg>
      <span className="relative px-2 text-center leading-tight">{label}<br /><span className="font-normal text-[10px]">hold 1.5s</span></span>
    </button>
  );
}
