// Client-side mirrors of the gateway invariants. The gateway is the authority; these exist so
// the handheld UI refuses early and explains why.
export const HOLD_MS = 1500;
export const MAX_TELEMETRY_AGE_MS = 5000;
export const OFFLINE_QUEUE_TTL_MS = 60_000;
export const R3_WINDOW_S = 120;
export const MAX_STEPS = 4;
export const R4_TAGS = ["ESTOP", "LOTO_RELEASE", "MACHINE_START", "SAFETY_PLC_PARAM"] as const;

/** Stepper only: the next pending step count after pressing - or +. Never a typed value. */
export function nextSteps(current: number, dir: -1 | 1): number {
  const n = current + dir;
  return Math.max(-MAX_STEPS, Math.min(MAX_STEPS, n));
}

export function targetValue(from: number, steps: number, stepSize: number): number {
  return Math.round((from + steps * stepSize) * 1e6) / 1e6;
}

export function holdProgress(startMs: number | null, nowMs: number): { progress: number; complete: boolean; heldMs: number } {
  if (startMs === null) return { progress: 0, complete: false, heldMs: 0 };
  const heldMs = Math.max(0, nowMs - startMs);
  return { progress: Math.min(1, heldMs / HOLD_MS), complete: heldMs >= HOLD_MS, heldMs };
}

export function writeBlockReason(s: { telemetry_age_ms: number; source_status: string } | null): string | null {
  if (!s) return "No telemetry yet";
  if (s.source_status !== "ONLINE") return `Source ${s.source_status} (Sparkplug death) - writes blocked`;
  if (s.telemetry_age_ms > MAX_TELEMETRY_AGE_MS) return `Telemetry stale ${(s.telemetry_age_ms / 1000).toFixed(1)} s > 5 s - writes blocked`;
  return null;
}

export function isR4(tag: string): boolean {
  return (R4_TAGS as readonly string[]).includes(tag);
}

export interface QueuedCommand { id: string; createdAt: number; tag: string; steps: number; }
/** Offline queue: entries older than 60 s are dropped. Nothing is ever sent automatically. */
export function pruneQueue(q: QueuedCommand[], nowMs: number): { live: QueuedCommand[]; expired: QueuedCommand[] } {
  const live: QueuedCommand[] = [];
  const expired: QueuedCommand[] = [];
  for (const c of q) (nowMs - c.createdAt > OFFLINE_QUEUE_TTL_MS ? expired : live).push(c);
  return { live, expired };
}
export const AUTO_SEND_ON_RECONNECT = false as const;

export function newKey(): string {
  const a = new Uint8Array(12);
  globalThis.crypto.getRandomValues(a);
  return "hf-" + Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}
