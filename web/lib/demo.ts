// Offline demo backend: a compact TS port of the twin + the same 5-step safety loop, so static /
// preview builds work with no gateway. The Python gateway remains the reference implementation.
import { sha256 } from "./sha256";
import { HOLD_MS, MAX_TELEMETRY_AGE_MS, OFFLINE_QUEUE_TTL_MS, R3_WINDOW_S, isR4 } from "./safety";
import { Refusal, type Backend, type ChaosAction, type CommitReq, type CommitRes, type PreviewRes, type Receipt, type Sample, type Status, type TagSpec } from "./types";

const T = (name: string, label: string, unit: string, risk_class: TagSpec["risk_class"], min_val: number | null = null, max_val: number | null = null, step_size: number | null = null, max_rate_per_min: number | null = null, interlocks: string[] = [], description = ""): TagSpec =>
  ({ name, label, unit, risk_class, min_val, max_val, step_size, max_rate_per_min, interlocks, writable: ["R1", "R2", "R3"].includes(risk_class), refused_by_design: risk_class === "R4", description });
export const DEMO_TAGS: TagSpec[] = [
  T("ROOM1_SETPOINT", "Cold room 1 setpoint", "degC", "R1", 1, 10, 0.5, 2),
  T("ROOM2_SETPOINT", "Cold room 2 setpoint", "degC", "R1", 1, 10, 0.5, 2),
  T("CHWS_SETPOINT", "CHW supply setpoint", "degC", "R2", -4, 8, 0.5, 1, ["CHWS_BELOW_ROOM_SP"]),
  T("CH1_STAGE", "CH-1 compressor stage", "stage", "R2", 0, 4, 1, 1, ["STAGE_REQUIRES_ENABLE"]),
  T("CH2_STAGE", "CH-2 compressor stage", "stage", "R2", 0, 4, 1, 1, ["STAGE_REQUIRES_ENABLE"]),
  T("ROOM1_DEFROST", "Room 1 defrost", "bool", "R2", 0, 1, 1, 1, ["ONE_DEFROST_AT_A_TIME"]),
  T("ROOM2_DEFROST", "Room 2 defrost", "bool", "R2", 0, 1, 1, 1, ["ONE_DEFROST_AT_A_TIME"]),
  T("CH1_ENABLE", "CH-1 enable", "bool", "R3", 0, 1, 1, 1, ["ONE_CHILLER_MIN", "DISABLE_REQUIRES_STAGE_ZERO"]),
  T("CH2_ENABLE", "CH-2 enable", "bool", "R3", 0, 1, 1, 1, ["ONE_CHILLER_MIN", "DISABLE_REQUIRES_STAGE_ZERO"]),
  T("ESTOP", "Emergency stop", "bool", "R4", null, null, null, null, [], "Hardwired; never remote"),
  T("LOTO_RELEASE", "Lockout/tagout release", "bool", "R4", null, null, null, null, [], "OSHA 1910.147: removed in person by the authorized employee"),
  T("MACHINE_START", "Machinery start", "bool", "R4", null, null, null, null, [], "Never started remotely"),
  T("SAFETY_PLC_PARAM", "Safety-PLC parameter", "raw", "R4", null, null, null, null, [], "Safety-rated settings never remote-writable"),
];
const LOTO: Record<string, string[]> = { "CH-1": ["CH1_ENABLE", "CH1_STAGE"], "CH-2": ["CH2_ENABLE", "CH2_STAGE"], ROOM1: ["ROOM1_SETPOINT", "ROOM1_DEFROST"], ROOM2: ["ROOM2_SETPOINT", "ROOM2_DEFROST"] };

function mulberry(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export class Twin {
  t = 0; tags: Record<string, number>; loto: Record<string, boolean> = { "CH-1": false, "CH-2": false, ROOM1: false, ROOM2: false }; rngState: number;
  constructor(seed = 42) { this.rngState = seed; this.tags = { CHWS_SETPOINT: 0, CHWS_TEMP: 0.4, CHWR_TEMP: 3, CHW_FLOW: 12, CH1_ENABLE: 1, CH2_ENABLE: 1, CH1_STAGE: 2, CH2_STAGE: 1, ROOM1_TEMP: 4.2, ROOM1_SETPOINT: 4, ROOM1_DEFROST: 0, ROOM2_TEMP: 3.1, ROOM2_SETPOINT: 3, ROOM2_DEFROST: 0, PLANT_KW: 0, ESTOP: 0, LOTO_RELEASE: 0, MACHINE_START: 0, SAFETY_PLC_PARAM: 0 }; }
  clone(): Twin { const c = new Twin(); c.t = this.t; c.tags = { ...this.tags }; c.loto = { ...this.loto }; c.rngState = this.rngState; return c; }
  lotoLocked(tag: string) { return Object.entries(this.loto).some(([g, l]) => l && LOTO[g].includes(tag)); }
  capacity() { let c = 0; for (const i of [1, 2]) if (this.tags[`CH${i}_ENABLE`] && !this.loto[`CH-${i}`]) c += this.tags[`CH${i}_STAGE`] * 40; return c; }
  alarms() { const a: string[] = []; for (const r of [1, 2]) if (this.tags[`ROOM${r}_TEMP`] > this.tags[`ROOM${r}_SETPOINT`] + 3) a.push(`ROOM${r}_HIGH_TEMP`); if (this.tags.CHWS_TEMP > 9) a.push("CHWS_HIGH_TEMP"); if (this.capacity() <= 0) a.push("NO_COOLING_CAPACITY"); return a; }
  step() {
    const g = this.tags; const rnd = mulberry(this.rngState); this.rngState = Math.floor(rnd() * 2 ** 31);
    const ambient = 24 + 1.2 * Math.sin((2 * Math.PI * this.t) / 3600) + (rnd() - 0.5) * 0.1;
    const mcp = g.CHW_FLOW * 1.03 * 3.9; let load = 0;
    for (const r of [1, 2]) {
      const temp = g[`ROOM${r}_TEMP`], sp = g[`ROOM${r}_SETPOINT`];
      const qEnv = 2.4 * (ambient - temp); const defrost = g[`ROOM${r}_DEFROST`];
      const valve = defrost ? 0 : Math.min(1, Math.max(0, 0.35 + 0.9 * (temp - sp)));
      const qCoil = 22 * valve * Math.max(0, temp - g.CHWS_TEMP); load += qCoil;
      g[`ROOM${r}_TEMP`] = temp + (qEnv + (defrost ? 18 : 0) - qCoil) / 20000;
    }
    const chwr = g.CHWS_TEMP + load / mcp; const qCh = Math.min(this.capacity(), Math.max(0, mcp * (chwr - g.CHWS_SETPOINT)));
    g.CHWS_TEMP += (chwr - qCh / mcp - g.CHWS_TEMP) / 120; g.CHWR_TEMP = chwr;
    g.PLANT_KW = qCh / 3.6 + 7.5 + (g.CH1_ENABLE + g.CH2_ENABLE) * 3; this.t += 1;
  }
  sample(): Sample { const g = this.tags; return { t: this.t, CHWS_TEMP: g.CHWS_TEMP, CHWR_TEMP: g.CHWR_TEMP, ROOM1_TEMP: g.ROOM1_TEMP, ROOM2_TEMP: g.ROOM2_TEMP, PLANT_KW: g.PLANT_KW, alarms: this.alarms() }; }
  run(s: number, every = 30): Sample[] { const out = [this.sample()]; for (let i = 1; i <= s; i++) { this.step(); if (i % every === 0) out.push(this.sample()); } return out; }
}

const canon = (o: unknown): string => JSON.stringify(o, (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
export function contentHash(r: Pick<Receipt, "event" | "actor" | "tag" | "payload">) { return sha256(canon({ actor: r.actor, event: r.event, payload: r.payload, tag: r.tag })); }
export function entryHash(prev: string, ch: string, ts: number, seq: number) { return sha256(`${prev}|${ch}|${ts.toFixed(6)}|${seq}`); }
export function verifyChain(rows: Receipt[]) { let prev = "0".repeat(64); for (const r of rows) { const ch = contentHash(r); if (ch !== r.content_hash) return { ok: false, count: rows.length, broken_at: r.seq, reason: "content_hash mismatch" }; if (r.prev_hash !== prev || entryHash(prev, ch, r.ts, r.seq) !== r.entry_hash) return { ok: false, count: rows.length, broken_at: r.seq, reason: "chain mismatch" }; prev = r.entry_hash; } return { ok: true, count: rows.length, head: prev }; }

export class DemoBackend implements Backend {
  mode = "demo" as const; twin = new Twin(42); version = 1; lastTel = 0; frozen = false; online = true; dropWrite = false;
  receipts: Receipt[] = []; previews = new Map<string, PreviewRes>(); approvals = new Map<string, { previewId: string; requester: string; key: string; expires: number; status: string }>(); idem = new Map<string, { pid: string; res: CommitRes }>(); hist: Record<string, [number, number][]> = {};
  constructor(public now: () => number = () => Date.now() / 1000) { this.lastTel = now(); }
  tickTo() { const n = this.now(); const steps = Math.min(30, Math.floor(n - this.twin.t - this.base)); for (let i = 0; i < steps; i++) this.twin.step(); if (!this.frozen) this.lastTel = n; }
  base = 0; private started = false;
  private ensure() { if (!this.started) { this.base = this.now(); this.started = true; } this.tickTo(); }
  private log(event: string, actor: string, tag: string | null, payload: Record<string, unknown>): Receipt {
    const ts = this.now(); const ch = contentHash({ event, actor, tag, payload }); const dup = this.receipts.find((r) => r.content_hash === ch); if (dup) return dup;
    const prev = this.receipts.at(-1)?.entry_hash ?? "0".repeat(64); const seq = this.receipts.length + 1;
    const r: Receipt = { seq, ts, event, actor, tag, payload, content_hash: ch, prev_hash: prev, entry_hash: entryHash(prev, ch, ts, seq) }; this.receipts.push(r); return r;
  }
  private age() { return Math.max(0, this.now() - this.lastTel); }
  private guard(actor: string, tag: string | null) { const age = this.age(); if (age * 1000 > MAX_TELEMETRY_AGE_MS || !this.online) { this.log("REFUSED_STALE", actor, tag, { age_s: +age.toFixed(3), source_status: this.online ? "ONLINE" : "OFFLINE", at: this.now() }); throw new Refusal("STALE_TELEMETRY", `Writes refused: telemetry ${age.toFixed(1)} s / source ${this.online ? "ONLINE" : "OFFLINE"}`); } }
  async tags() { return DEMO_TAGS; }
  async status(): Promise<Status> { this.ensure(); return { server_time: this.now(), telemetry_age_ms: Math.round(this.age() * 1000), source_status: this.online ? "ONLINE" : "OFFLINE", fresh: this.age() <= 5 && this.online, state_version: this.version, tags: { ...this.twin.tags }, loto: { ...this.twin.loto }, loto_locked_tags: DEMO_TAGS.filter((t) => this.twin.lotoLocked(t.name)).map((t) => t.name), alarms: this.twin.alarms(), sim_t: this.twin.t }; }
  private check(tag: string, from: number, to: number): string[] {
    const s = DEMO_TAGS.find((x) => x.name === tag)!; const v: string[] = []; const g = this.twin.tags;
    if (s.min_val !== null && to < s.min_val) v.push(`MIN_BOUND: ${to} < ${s.min_val}`);
    if (s.max_val !== null && to > s.max_val) v.push(`MAX_BOUND: ${to} > ${s.max_val}`);
    const recent = (this.hist[tag] ?? []).filter(([t]) => this.now() - t < 60).reduce((a, [, d]) => a + d, 0);
    if (s.max_rate_per_min !== null && recent + Math.abs(to - from) > s.max_rate_per_min + 1e-9) v.push(`RATE_LIMIT: ${recent + Math.abs(to - from)} ${s.unit}/min > ${s.max_rate_per_min}`);
    if (this.twin.lotoLocked(tag)) v.push("LOTO_LOCKED: equipment locked out/tagged out (OSHA 1910.147)");
    for (const il of s.interlocks) {
      if (il === "STAGE_REQUIRES_ENABLE" && to > 0 && !g[`CH${tag[2]}_ENABLE`]) v.push("INTERLOCK STAGE_REQUIRES_ENABLE");
      if (il === "ONE_CHILLER_MIN" && to === 0 && !g[tag === "CH1_ENABLE" ? "CH2_ENABLE" : "CH1_ENABLE"]) v.push("INTERLOCK ONE_CHILLER_MIN");
      if (il === "DISABLE_REQUIRES_STAGE_ZERO" && to === 0 && g[tag.replace("ENABLE", "STAGE")] > 0) v.push(`INTERLOCK DISABLE_REQUIRES_STAGE_ZERO: ${tag.replace("ENABLE", "STAGE")}=${g[tag.replace("ENABLE", "STAGE")]}`);
      if (il === "ONE_DEFROST_AT_A_TIME" && to === 1 && g[tag === "ROOM1_DEFROST" ? "ROOM2_DEFROST" : "ROOM1_DEFROST"]) v.push("INTERLOCK ONE_DEFROST_AT_A_TIME");
      if (il === "CHWS_BELOW_ROOM_SP" && to >= Math.min(g.ROOM1_SETPOINT, g.ROOM2_SETPOINT) - 1) v.push("INTERLOCK CHWS_BELOW_ROOM_SP");
    }
    return v;
  }
  async r4Attempt(operator: string, tag: string) { this.log("REFUSED_R4", operator, tag, { layer: "gateway", reason: "R4 refused by design", at: this.now() }); throw new Refusal("R4_REFUSED_BY_DESIGN", `${tag} is R4: refused by design`); }
  async preview(operator: string, tag: string, steps: number): Promise<PreviewRes> {
    this.ensure(); if (isR4(tag)) return this.r4Attempt(operator, tag) as never;
    const s = DEMO_TAGS.find((x) => x.name === tag); if (!s || !s.writable) throw new Refusal("READ_ONLY", `${tag} not writable`);
    if (!Number.isInteger(steps) || steps === 0 || Math.abs(steps) > 4) throw new Refusal("BAD_STEPS", "steps must be +/-1..4");
    this.guard(operator, tag);
    const from = this.twin.tags[tag]; const to = Math.round((from + steps * (s.step_size ?? 1)) * 1e6) / 1e6;
    const violations = this.check(tag, from, to);
    const baseline = this.twin.clone().run(900); const prop = this.twin.clone();
    if (!violations.some((v) => v.includes("_BOUND"))) prop.tags[tag] = to;
    const proposed = prop.run(900);
    const b = new Set(baseline.flatMap((x) => x.alarms)); const warnings = [...new Set(proposed.flatMap((x) => x.alarms))].filter((a) => !b.has(a)).map((a) => `PROJECTED_ALARM ${a}`);
    const end = proposed.at(-1)!; const err = [end.ROOM1_TEMP - this.twin.tags.ROOM1_SETPOINT, end.ROOM2_TEMP - this.twin.tags.ROOM2_SETPOINT].sort((x, y) => Math.abs(y) - Math.abs(x))[0];
    const p: PreviewRes = { preview_id: sha256(`${tag}${this.now()}${Math.random()}`).slice(0, 12), state_version: this.version, tag, steps, from_value: from, to_value: to, risk_class: s.risk_class, verdict: violations.length ? "blocked" : warnings.length ? "warn" : "ok", violations, warnings, trajectory: { horizon_s: 900, baseline, proposed }, advisory: `ADVISORY ONLY - non-autonomous, never auto-applied. Worst room error at +15 min ${err >= 0 ? "+" : ""}${err.toFixed(2)} degC; P-only (Kp=0.5) suggests CHWS trim ${(-0.5 * err).toFixed(2)} degC.`, created_at: this.now() };
    this.previews.set(p.preview_id, p); this.log("PREVIEW", operator, tag, { preview_id: p.preview_id, from, to, verdict: p.verdict, violations, state_version: this.version }); return p;
  }
  private exec(p: PreviewRes, operator: string, approver: string | null, key: string): CommitRes {
    const from = this.twin.tags[p.tag]; const v = this.check(p.tag, from, p.to_value); if (v.length) throw new Refusal("RECHECK_FAILED", v.join("; "));
    if (this.dropWrite) this.dropWrite = false; else this.twin.tags[p.tag] = p.to_value;
    const readback = this.twin.tags[p.tag]; const verified = readback === p.to_value;
    if (verified) { this.version += 1; (this.hist[p.tag] ??= []).push([this.now(), Math.abs(p.to_value - from)]); }
    const receipt = this.log(verified ? "EXECUTED" : "READBACK_MISMATCH", operator, p.tag, { preview_id: p.preview_id, idempotency_key: key, from, to: p.to_value, readback, verified, approver, risk_class: p.risk_class, state_version: this.version });
    return { status: verified ? "EXECUTED" : "READBACK_MISMATCH", verified, readback, receipt, state_version: this.version, duplicate: false };
  }
  private drift(actor: string, p: PreviewRes, expected: number) { if (expected !== p.state_version || this.version !== p.state_version) { this.log("REFUSED_STATE_DRIFT", actor, p.tag, { preview_id: p.preview_id, expected, live: this.version }); throw new Refusal("STATE_DRIFT", "Live state changed since preview - re-run the dry-run"); } }
  async commit(req: CommitReq): Promise<CommitRes> {
    this.ensure(); const prior = this.idem.get(req.idempotency_key);
    if (prior) { if (prior.pid !== req.preview_id) throw new Refusal("IDEMPOTENCY_KEY_REUSE", "key bound to another preview"); return { ...prior.res, duplicate: true }; }
    const p = this.previews.get(req.preview_id); const now = this.now();
    if (req.client_created_at != null && (now - req.client_created_at) * 1000 > OFFLINE_QUEUE_TTL_MS) { this.log("EXPIRED_OFFLINE", req.operator, p?.tag ?? null, { key: req.idempotency_key }); throw new Refusal("OFFLINE_COMMAND_EXPIRED", "Queued > 60 s - discarded, never sent"); }
    if (req.queued_offline && !req.reconfirmed) throw new Refusal("RECONFIRM_REQUIRED", "Offline-queued commands never auto-send");
    this.guard(req.operator, p?.tag ?? null); if (!p) throw new Refusal("UNKNOWN_PREVIEW", "preview not found");
    if (now - p.created_at > 120) throw new Refusal("PREVIEW_EXPIRED", "preview older than 120 s");
    if (p.verdict === "blocked") throw new Refusal("PREVIEW_BLOCKED", p.violations.join("; "));
    this.drift(req.operator, p, req.expected_state_version);
    if (req.hold_ms < HOLD_MS) throw new Refusal("HOLD_REQUIRED", `Hold ${HOLD_MS} ms required`);
    if (p.risk_class === "R3") { const id = sha256(req.idempotency_key).slice(0, 10); this.approvals.set(id, { previewId: p.preview_id, requester: req.operator, key: req.idempotency_key, expires: now + R3_WINDOW_S, status: "PENDING" }); this.log("R3_PENDING_APPROVAL", req.operator, p.tag, { approval_id: id, expires_at: now + R3_WINDOW_S }); const res: CommitRes = { status: "PENDING_APPROVAL", approval_id: id, expires_at: now + R3_WINDOW_S, duplicate: false }; this.idem.set(req.idempotency_key, { pid: p.preview_id, res }); return res; }
    const res = this.exec(p, req.operator, null, req.idempotency_key); this.idem.set(req.idempotency_key, { pid: p.preview_id, res }); return res;
  }
  async approve(id: string, approver: string, hold_ms: number): Promise<CommitRes> {
    this.ensure(); const a = this.approvals.get(id); if (!a) throw new Refusal("UNKNOWN_APPROVAL", "not found"); const p = this.previews.get(a.previewId)!;
    if (a.status !== "PENDING") throw new Refusal("APPROVAL_CLOSED", a.status);
    if (this.now() > a.expires) { a.status = "EXPIRED"; this.log("R3_APPROVAL_EXPIRED", approver, p.tag, { approval_id: id }); throw new Refusal("APPROVAL_EXPIRED", "120 s window elapsed"); }
    if (approver === a.requester) { this.log("R3_SELF_APPROVAL_REFUSED", approver, p.tag, { approval_id: id, at: this.now() }); throw new Refusal("SELF_APPROVAL", "R3 needs a second, distinct operator"); }
    if (hold_ms < HOLD_MS) throw new Refusal("HOLD_REQUIRED", "hold required");
    this.guard(approver, p.tag); this.drift(approver, p, p.state_version); a.status = "APPROVED";
    const res = this.exec(p, a.requester, approver, a.key); this.idem.set(a.key, { pid: p.preview_id, res }); return res;
  }
  async audit() { return this.receipts.slice(-50); }
  async verify() { return verifyChain(this.receipts); }
  async chaos(action: ChaosAction, group = "CH-2") {
    this.ensure();
    if (action === "stale") { this.frozen = true; this.lastTel = this.now() - 6; } else if (action === "fresh") { this.frozen = false; this.lastTel = this.now(); }
    else if (action === "offline") this.online = false; else if (action === "online") this.online = true;
    else if (action === "loto") { this.twin.loto[group] = true; this.version++; this.log("LOTO_APPLIED", "field-tech", null, { group, at: this.now() }); }
    else if (action === "loto_clear") { this.twin.loto[group] = false; this.version++; this.log("LOTO_CLEARED_IN_FIELD", "field-tech-onsite", null, { group, at: this.now() }); }
    else if (action === "drop_write") this.dropWrite = true;
  }
}
