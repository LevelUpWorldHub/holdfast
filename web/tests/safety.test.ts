import { describe, expect, it } from "vitest";
import { DemoBackend, verifyChain } from "../lib/demo";
import { AUTO_SEND_ON_RECONNECT, HOLD_MS, holdProgress, nextSteps, pruneQueue, writeBlockReason } from "../lib/safety";
import { sha256 } from "../lib/sha256";
import { Refusal } from "../lib/types";

function mk() { let t = 1000; const b = new DemoBackend(() => t); return { b, adv: (s: number) => { t += s; } }; }
async function code(p: Promise<unknown>) { try { await p; return "OK"; } catch (e) { return e instanceof Refusal ? e.code : String(e); } }

describe("stepper only", () => {
  it("clamps step counts and never accepts a typed value", () => {
    expect(nextSteps(0, 1)).toBe(1); expect(nextSteps(4, 1)).toBe(4); expect(nextSteps(-4, -1)).toBe(-4);
  });
  it("demo backend rejects non-integer / oversized steps", async () => {
    const { b } = mk();
    expect(await code(b.preview("a", "ROOM1_SETPOINT", 2.5))).toBe("BAD_STEPS");
    expect(await code(b.preview("a", "ROOM1_SETPOINT", 9))).toBe("BAD_STEPS");
  });
});

describe("1.5 s hold", () => {
  it("is complete only at >= 1500 ms", () => {
    expect(HOLD_MS).toBe(1500);
    expect(holdProgress(0, 1499).complete).toBe(false);
    expect(holdProgress(0, 1500).complete).toBe(true);
    expect(holdProgress(null, 9999).complete).toBe(false);
  });
  it("gateway mirror refuses short holds", async () => {
    const { b } = mk(); const p = await b.preview("a", "ROOM1_SETPOINT", -1);
    expect(await code(b.commit({ operator: "a", preview_id: p.preview_id, idempotency_key: "k-short-1", expected_state_version: p.state_version, hold_ms: 1499 }))).toBe("HOLD_REQUIRED");
    const r = await b.commit({ operator: "a", preview_id: p.preview_id, idempotency_key: "k-long-1", expected_state_version: p.state_version, hold_ms: 1500 });
    expect(r.status).toBe("EXECUTED");
  });
});

describe("stale-data block", () => {
  it("blocks writes when telemetry > 5 s or source offline", async () => {
    expect(writeBlockReason({ telemetry_age_ms: 5001, source_status: "ONLINE" })).toMatch(/stale/);
    expect(writeBlockReason({ telemetry_age_ms: 10, source_status: "OFFLINE" })).toMatch(/OFFLINE/);
    expect(writeBlockReason({ telemetry_age_ms: 5000, source_status: "ONLINE" })).toBeNull();
    const { b } = mk(); await b.chaos("stale");
    expect(await code(b.preview("a", "ROOM1_SETPOINT", 1))).toBe("STALE_TELEMETRY");
  });
  it("offline queue expires at 60 s and never auto-sends", () => {
    expect(AUTO_SEND_ON_RECONNECT).toBe(false);
    const q = pruneQueue([{ id: "1", createdAt: 0, tag: "X", steps: 1 }, { id: "2", createdAt: 30_000, tag: "X", steps: 1 }], 61_000);
    expect(q.expired.map((c) => c.id)).toEqual(["1"]); expect(q.live.map((c) => c.id)).toEqual(["2"]);
  });
});

describe("R4 refusal", () => {
  it.each(["ESTOP", "LOTO_RELEASE", "MACHINE_START", "SAFETY_PLC_PARAM"])("%s refused and logged", async (tag) => {
    const { b } = mk();
    expect(await code(b.preview("a", tag, 1))).toBe("R4_REFUSED_BY_DESIGN");
    expect((await b.audit()).at(-1)?.event).toBe("REFUSED_R4");
  });
});

describe("exactly-once, R3, chain", () => {
  it("duplicate key applies once; R3 needs second operator; chain verifies and detects tamper", async () => {
    const { b, adv } = mk();
    const p = await b.preview("a", "ROOM1_SETPOINT", -1);
    const req = { operator: "a", preview_id: p.preview_id, idempotency_key: "k-dup-1", expected_state_version: p.state_version, hold_ms: 1500 };
    await b.commit(req); const d = await b.commit(req);
    expect(d.duplicate).toBe(true); expect((await b.status()).tags.ROOM1_SETPOINT).toBe(3.5);
    adv(61);
    await b.chaos("fresh");
    b.twin.tags.CH2_STAGE = 0;
    const r3 = await b.preview("a", "CH2_ENABLE", -1);
    const pend = await b.commit({ operator: "a", preview_id: r3.preview_id, idempotency_key: "k-r3-1", expected_state_version: r3.state_version, hold_ms: 1500 });
    expect(await code(b.approve(pend.approval_id!, "a", 1500))).toBe("SELF_APPROVAL");
    expect((await b.approve(pend.approval_id!, "b", 1500)).status).toBe("EXECUTED");
    expect(verifyChain(b.receipts).ok).toBe(true);
    b.receipts[1] = { ...b.receipts[1], actor: "mallory" };
    expect(verifyChain(b.receipts).ok).toBe(false);
  });
  it("sha256 matches known vector", () => {
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
