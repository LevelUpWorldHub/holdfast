"""The Holdfast 5-step safety write loop (transport-agnostic, clock-injectable).

1. Freshness & liveness guard   (telemetry age <= 5 s, Sparkplug source ONLINE)
2. 900 s dry-run preview        (deep clone, bounds/rate/interlock/LOTO, trajectory)
3. Human confirmation           (1.5 s hold for R1-R3; R3 needs a 2nd distinct operator <= 120 s)
4. Idempotent exactly-once exec (idempotency_key + expected_state_version; offline queue expiry 60 s)
5. Read-back verify + receipt   (hash-chained, append-only)
"""
from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from typing import Callable

from holdfast_sim import TAGS, PlantTwin, RiskClass
from holdfast_sim.adapters import InProcTransport, SourceStatus
from holdfast_sim.tags import LOTO_GROUPS

from .audit import AuditLog

MAX_TELEMETRY_AGE_S = 5.0
PREVIEW_HORIZON_S = 900
PREVIEW_TTL_S = 120.0
HOLD_MS_REQUIRED = 1500
R3_APPROVAL_WINDOW_S = 120.0
OFFLINE_QUEUE_TTL_S = 60.0
MAX_STEPS_PER_COMMAND = 4


class SafetyRefusal(Exception):
    def __init__(self, code: str, message: str, http_status: int = 409, **extra) -> None:
        super().__init__(message)
        self.code, self.message, self.http_status, self.extra = code, message, http_status, extra

    def to_dict(self) -> dict:
        return {"code": self.code, "message": self.message, **self.extra}


@dataclass
class Preview:
    preview_id: str
    operator: str
    tag: str
    steps: int
    from_value: float
    to_value: float
    risk_class: str
    state_version: int
    created_at: float
    verdict: str  # ok | warn | blocked
    violations: list[str]
    warnings: list[str]
    trajectory: dict
    advisory: str


@dataclass
class PendingApproval:
    approval_id: str
    preview_id: str
    requester: str
    idempotency_key: str
    created_at: float
    expires_at: float
    status: str = "PENDING"


class FakeClock:
    def __init__(self, t: float = 1_000_000.0) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t

    def advance(self, s: float) -> None:
        self.t += s


@dataclass
class Engine:
    seed: int = 42
    audit_path: str = ":memory:"
    clock: Callable[[], float] = time.time
    twin: PlantTwin = None  # type: ignore[assignment]
    transport: InProcTransport = None  # type: ignore[assignment]
    audit: AuditLog = None  # type: ignore[assignment]
    state_version: int = 1
    last_telemetry_at: float = 0.0
    telemetry_frozen: bool = False
    previews: dict = field(default_factory=dict)
    approvals: dict = field(default_factory=dict)
    idempotency: dict = field(default_factory=dict)  # key -> (preview_id, result)
    write_history: dict = field(default_factory=dict)  # tag -> [(t, abs_delta)]

    def __post_init__(self) -> None:
        self.twin = self.twin or PlantTwin(seed=self.seed)
        self.transport = self.transport or InProcTransport(self.twin)
        self.audit = self.audit or AuditLog(self.audit_path)
        self.last_telemetry_at = self.clock()

    # ------------------------------------------------------------- telemetry
    def tick(self, seconds: int = 1) -> None:
        for _ in range(seconds):
            self.twin.step(1.0)
        if not self.telemetry_frozen:
            self.last_telemetry_at = self.clock()

    def telemetry_age_s(self) -> float:
        return max(0.0, self.clock() - self.last_telemetry_at)

    def status(self) -> dict:
        snap = self.twin.snapshot()
        return {
            "server_time": self.clock(),
            "telemetry_age_ms": int(self.telemetry_age_s() * 1000),
            "source_status": self.transport.status().value,
            "fresh": self._is_fresh(),
            "state_version": self.state_version,
            "tags": snap["tags"],
            "loto": snap["loto"],
            "loto_locked_tags": sorted(t for t in TAGS if self.twin.loto_locked(t)),
            "alarms": snap["alarms"],
            "sim_t": snap["t"],
        }

    def _is_fresh(self) -> bool:
        return self.telemetry_age_s() <= MAX_TELEMETRY_AGE_S and self.transport.status() == SourceStatus.ONLINE

    def _guard_fresh(self, actor: str, tag: str | None, stage: str) -> None:
        age = self.telemetry_age_s()
        st = self.transport.status()
        if age > MAX_TELEMETRY_AGE_S or st != SourceStatus.ONLINE:
            payload = {"stage": stage, "telemetry_age_s": round(age, 3), "source_status": st.value, "at": self.clock()}
            self.audit.append(self.clock(), "REFUSED_STALE", actor, tag, payload)
            raise SafetyRefusal("STALE_TELEMETRY",
                                f"Writes refused: telemetry age {age:.1f}s / source {st.value} (limit {MAX_TELEMETRY_AGE_S}s, ONLINE)",
                                423, telemetry_age_s=round(age, 3), source_status=st.value)

    # ------------------------------------------------------------- R4
    def refuse_r4(self, actor: str, tag: str, layer: str, detail: dict | None = None) -> SafetyRefusal:
        payload = {"layer": layer, "reason": "R4 refused by design", "detail": detail or {}, "at": self.clock(),
                   "nonce": uuid.uuid4().hex}
        self.audit.append(self.clock(), "REFUSED_R4", actor, tag, payload)
        return SafetyRefusal("R4_REFUSED_BY_DESIGN",
                             f"{tag} is R4: refused by design. {TAGS[tag].description}".strip(), 403, layer=layer)

    # ------------------------------------------------------------- safety checks
    def _check(self, tag: str, from_v: float, to_v: float, steps: int) -> list[str]:
        spec = TAGS[tag]
        v: list[str] = []
        if spec.min_val is not None and to_v < spec.min_val - 1e-9:
            v.append(f"MIN_BOUND: {to_v} < {spec.min_val}")
        if spec.max_val is not None and to_v > spec.max_val + 1e-9:
            v.append(f"MAX_BOUND: {to_v} > {spec.max_val}")
        now = self.clock()
        recent = sum(d for (t, d) in self.write_history.get(tag, []) if now - t < 60.0)
        if spec.max_rate_per_min is not None and recent + abs(to_v - from_v) > spec.max_rate_per_min + 1e-9:
            v.append(f"RATE_LIMIT: {recent + abs(to_v - from_v):g} {spec.unit}/min > {spec.max_rate_per_min:g}")
        if self.twin.loto_locked(tag):
            v.append("LOTO_LOCKED: equipment is locked out/tagged out (OSHA 1910.147)")
        tg = self.twin.tags
        for il in spec.interlocks:
            if il == "STAGE_REQUIRES_ENABLE":
                n = tag[2]
                if to_v > 0 and not tg[f"CH{n}_ENABLE"]:
                    v.append(f"INTERLOCK STAGE_REQUIRES_ENABLE: CH{n}_ENABLE=0")
            elif il == "ONE_CHILLER_MIN":
                other = "CH2_ENABLE" if tag == "CH1_ENABLE" else "CH1_ENABLE"
                if to_v == 0 and not tg[other]:
                    v.append("INTERLOCK ONE_CHILLER_MIN: cannot disable the last running chiller")
            elif il == "DISABLE_REQUIRES_STAGE_ZERO":
                st = tag.replace("ENABLE", "STAGE")
                if to_v == 0 and tg[st] > 0:
                    v.append(f"INTERLOCK DISABLE_REQUIRES_STAGE_ZERO: {st}={tg[st]:g}")
            elif il == "ONE_DEFROST_AT_A_TIME":
                other = "ROOM2_DEFROST" if tag == "ROOM1_DEFROST" else "ROOM1_DEFROST"
                if to_v == 1 and tg[other]:
                    v.append("INTERLOCK ONE_DEFROST_AT_A_TIME")
            elif il == "CHWS_BELOW_ROOM_SP":
                if to_v >= min(tg["ROOM1_SETPOINT"], tg["ROOM2_SETPOINT"]) - 1.0:
                    v.append("INTERLOCK CHWS_BELOW_ROOM_SP: supply must stay >=1 degC below room setpoints")
        return v

    # ------------------------------------------------------------- step 2: preview
    def preview(self, operator: str, tag: str, steps: int) -> Preview:
        if tag not in TAGS:
            raise SafetyRefusal("UNKNOWN_TAG", f"unknown tag {tag}", 404)
        spec = TAGS[tag]
        if spec.risk_class == RiskClass.R4:
            raise self.refuse_r4(operator, tag, "gateway")
        if spec.risk_class == RiskClass.R0:
            raise SafetyRefusal("READ_ONLY", f"{tag} is R0 read-only telemetry", 403)
        if not isinstance(steps, int) or steps == 0 or abs(steps) > MAX_STEPS_PER_COMMAND:
            raise SafetyRefusal("BAD_STEPS", f"steps must be a non-zero int within +/-{MAX_STEPS_PER_COMMAND}", 422)
        self._guard_fresh(operator, tag, "preview")
        from_v = self.transport.read(tag)
        to_v = round(from_v + steps * float(spec.step_size), 6)
        if spec.unit in ("bool", "stage"):
            to_v = int(round(to_v))
        violations = self._check(tag, from_v, to_v, steps)
        if violations and any(x.startswith(("MIN_BOUND", "MAX_BOUND")) for x in violations):
            traj = self.twin.preview({}, PREVIEW_HORIZON_S)
            traj["proposed"] = traj["baseline"]
        else:
            traj = self.twin.preview({tag: to_v}, PREVIEW_HORIZON_S)
        base_alarms = set(a for s in traj["baseline"] for a in s["alarms"])
        prop_alarms = set(a for s in traj["proposed"] for a in s["alarms"])
        warnings = [f"PROJECTED_ALARM {a}" for a in sorted(prop_alarms - base_alarms)]
        verdict = "blocked" if violations else ("warn" if warnings else "ok")
        p = Preview(uuid.uuid4().hex[:12], operator, tag, steps, from_v, to_v, spec.risk_class.value,
                    self.state_version, self.clock(), verdict, violations, warnings, traj, self._advisory(tag, traj))
        self.previews[p.preview_id] = p
        self.audit.append(self.clock(), "PREVIEW", operator, tag, {
            "preview_id": p.preview_id, "from": from_v, "to": to_v, "steps": steps, "verdict": verdict,
            "violations": violations, "warnings": warnings, "state_version": self.state_version})
        return p

    def _advisory(self, tag: str, traj: dict) -> str:
        end = traj["proposed"][-1]
        tg = self.twin.tags
        errs = [end[f"ROOM{r}_TEMP"] - tg[f"ROOM{r}_SETPOINT"] for r in (1, 2)]
        worst = max(errs, key=abs)
        hint = round(-0.5 * worst, 2)  # P-only estimate, Kp=0.5
        return (f"ADVISORY ONLY - non-autonomous, never auto-applied. Projected worst room error at +15 min "
                f"{worst:+.2f} degC; a P-only estimate (Kp=0.5) suggests a CHWS setpoint trim of {hint:+.2f} degC.")

    # ------------------------------------------------------------- steps 3-5
    def commit(self, operator: str, preview_id: str, idempotency_key: str, expected_state_version: int,
               hold_ms: int, client_created_at: float | None = None, queued_offline: bool = False,
               reconfirmed: bool = False) -> dict:
        # exactly-once: a key that was already processed returns the original outcome, no new effect
        if idempotency_key in self.idempotency:
            pid, result = self.idempotency[idempotency_key]
            if pid != preview_id:
                raise SafetyRefusal("IDEMPOTENCY_KEY_REUSE", "idempotency_key already bound to another preview", 409)
            return {**result, "duplicate": True}
        p: Preview | None = self.previews.get(preview_id)
        tag = p.tag if p else None
        now = self.clock()
        # offline queue: expire after 60 s, never auto-send on reconnect
        if client_created_at is not None and now - client_created_at > OFFLINE_QUEUE_TTL_S:
            self.audit.append(now, "EXPIRED_OFFLINE", operator, tag, {
                "idempotency_key": idempotency_key, "age_s": round(now - client_created_at, 3)})
            raise SafetyRefusal("OFFLINE_COMMAND_EXPIRED", "Queued command older than 60 s - discarded, never sent", 410)
        if queued_offline and not reconfirmed:
            self.audit.append(now, "REFUSED_AUTOSEND", operator, tag, {"idempotency_key": idempotency_key})
            raise SafetyRefusal("RECONFIRM_REQUIRED", "Offline-queued commands are never auto-sent; operator must re-confirm", 409)
        self._guard_fresh(operator, tag, "commit")
        if p is None:
            raise SafetyRefusal("UNKNOWN_PREVIEW", "preview not found", 404)
        if now - p.created_at > PREVIEW_TTL_S:
            raise SafetyRefusal("PREVIEW_EXPIRED", "preview older than 120 s; run a new dry-run", 410)
        if p.verdict == "blocked":
            raise SafetyRefusal("PREVIEW_BLOCKED", "preview has safety violations", 409, violations=p.violations)
        self._guard_version(operator, p, expected_state_version, idempotency_key)
        if hold_ms < HOLD_MS_REQUIRED:
            raise SafetyRefusal("HOLD_REQUIRED", f"press-and-hold {HOLD_MS_REQUIRED} ms required (got {hold_ms})", 428)
        if p.risk_class == "R3":
            a = PendingApproval(uuid.uuid4().hex[:10], preview_id, operator, idempotency_key, now, now + R3_APPROVAL_WINDOW_S)
            self.approvals[a.approval_id] = a
            self.audit.append(now, "R3_PENDING_APPROVAL", operator, p.tag, {
                "approval_id": a.approval_id, "preview_id": preview_id, "expires_at": a.expires_at,
                "idempotency_key": idempotency_key})
            result = {"status": "PENDING_APPROVAL", "approval_id": a.approval_id, "expires_at": a.expires_at,
                      "duplicate": False}
            self.idempotency[idempotency_key] = (preview_id, result)
            return result
        result = self._execute(p, operator, None, idempotency_key)
        self.idempotency[idempotency_key] = (preview_id, result)
        return result

    def approve(self, approver: str, approval_id: str, hold_ms: int) -> dict:
        a: PendingApproval | None = self.approvals.get(approval_id)
        if a is None:
            raise SafetyRefusal("UNKNOWN_APPROVAL", "approval not found", 404)
        p = self.previews[a.preview_id]
        now = self.clock()
        if a.status != "PENDING":
            raise SafetyRefusal("APPROVAL_CLOSED", f"approval is {a.status}", 409)
        if now > a.expires_at:
            a.status = "EXPIRED"
            self.audit.append(now, "R3_APPROVAL_EXPIRED", approver, p.tag, {"approval_id": approval_id})
            raise SafetyRefusal("APPROVAL_EXPIRED", "second-operator window (120 s) elapsed", 410)
        if approver == a.requester:
            self.audit.append(now, "R3_SELF_APPROVAL_REFUSED", approver, p.tag, {"approval_id": approval_id, "at": now})
            raise SafetyRefusal("SELF_APPROVAL", "R3 requires a second, distinct operator", 403)
        if hold_ms < HOLD_MS_REQUIRED:
            raise SafetyRefusal("HOLD_REQUIRED", f"press-and-hold {HOLD_MS_REQUIRED} ms required", 428)
        self._guard_fresh(approver, p.tag, "approve")
        self._guard_version(approver, p, p.state_version, a.idempotency_key)
        a.status = "APPROVED"
        result = self._execute(p, a.requester, approver, a.idempotency_key)
        self.idempotency[a.idempotency_key] = (p.preview_id, result)
        return result

    def _guard_version(self, actor: str, p: Preview, expected: int, key: str) -> None:
        if expected != p.state_version or self.state_version != p.state_version:
            self.audit.append(self.clock(), "REFUSED_STATE_DRIFT", actor, p.tag, {
                "preview_id": p.preview_id, "expected": expected, "preview_version": p.state_version,
                "live_version": self.state_version, "idempotency_key": key})
            raise SafetyRefusal("STATE_DRIFT", "live state changed since preview; re-run the dry-run", 409,
                                live_state_version=self.state_version)

    def _execute(self, p: Preview, operator: str, approver: str | None, key: str) -> dict:
        live_from = self.transport.read(p.tag)
        violations = self._check(p.tag, live_from, p.to_value, p.steps)  # re-check against live state
        if violations:
            self.audit.append(self.clock(), "REFUSED_RECHECK", operator, p.tag, {"preview_id": p.preview_id,
                                                                                 "violations": violations})
            raise SafetyRefusal("RECHECK_FAILED", "live re-check failed", 409, violations=violations)
        self.transport.write(p.tag, p.to_value)
        readback = self.transport.read(p.tag)
        verified = abs(readback - p.to_value) < 1e-9
        now = self.clock()
        if verified:
            self.state_version += 1
            self.write_history.setdefault(p.tag, []).append((now, abs(p.to_value - live_from)))
        receipt = self.audit.append(now, "EXECUTED" if verified else "READBACK_MISMATCH", operator, p.tag, {
            "preview_id": p.preview_id, "idempotency_key": key, "from": live_from, "to": p.to_value,
            "readback": readback, "verified": verified, "approver": approver, "risk_class": p.risk_class,
            "state_version": self.state_version})
        return {"status": "EXECUTED" if verified else "READBACK_MISMATCH", "verified": verified, "readback": readback,
                "receipt": receipt, "state_version": self.state_version, "duplicate": False}

    # ------------------------------------------------------------- chaos / fault injection
    def apply_loto(self, group: str, locked: bool, actor: str = "field-tech") -> None:
        """LOTO is applied physically in the field; the twin mirrors it. Remote release is R4."""
        if group not in LOTO_GROUPS:
            raise SafetyRefusal("UNKNOWN_GROUP", group, 404)
        if not locked:
            raise self.refuse_r4(actor, "LOTO_RELEASE", "gateway", {"group": group})
        self.twin.loto[group] = True
        self.state_version += 1
        self.audit.append(self.clock(), "LOTO_APPLIED", actor, None, {"group": group, "at": self.clock()})

    def field_clear_loto(self, group: str, actor: str) -> None:
        """Only for the simulator reset (models the authorized employee removing the lock on site)."""
        self.twin.loto[group] = False
        self.state_version += 1
        self.audit.append(self.clock(), "LOTO_CLEARED_IN_FIELD", actor, None, {"group": group, "at": self.clock()})
