# Holdfast

> The one-handed plant remote that shows you the next 15 minutes before you change anything, then proves what happened.

Holdfast is an MVP handheld remote for a small thermal plant (2 chillers, a chilled-glycol loop, 2 cold-storage rooms). Every write goes through a 5-step safety loop and ends in an append-only, hash-chained receipt.

## Layout

| Path | What it is |
|---|---|
| `sim/holdfast_sim/` | Seeded deterministic plant twin (1 s fixed-step), 900 s dry-run preview on a deep clone, per-tag safety metadata, protocol adapters (in-process, OPC UA via `asyncua`, Modbus TCP via `pymodbus`, MQTT Sparkplug B birth/death tracker) |
| `gateway/holdfast_gateway/` | `engine.py` (5-step write loop, clock-injectable), `audit.py` (SQLite append-only hash chain), `app.py` (FastAPI) |
| `db/schema.sql` | Postgres/Supabase DDL (Drizzle-compatible) with UPDATE/DELETE/TRUNCATE-blocking triggers |
| `tests/` | pytest proof suite (47 tests) |
| `scripts/e2e_smoke.py` | Live E2E against a running uvicorn |
| `web/` | Next.js 16 App Router + Tailwind 4 one-handed remote UI, offline demo twin fallback |

## Tags and risk classes

| Class | Tags | Rule |
|---|---|---|
| R0 | CHWS_TEMP, CHWR_TEMP, CHW_FLOW, ROOM1/2_TEMP, PLANT_KW | read-only |
| R1 | ROOM1/2_SETPOINT (1–10 °C, 0.5 step, ≤2 °C/min) | 1.5 s hold |
| R2 | CHWS_SETPOINT (−4–8 °C, 0.5 step, ≤1 °C/min), CH1/2_STAGE (0–4), ROOM1/2_DEFROST | 1.5 s hold |
| R3 | CH1/2_ENABLE | 1.5 s hold + second distinct operator within 120 s |
| R4 | ESTOP, LOTO_RELEASE, MACHINE_START, SAFETY_PLC_PARAM | refused by design at the schema, gateway, and transport layers, every attempt audited |

Interlocks: STAGE_REQUIRES_ENABLE, ONE_CHILLER_MIN, DISABLE_REQUIRES_STAGE_ZERO, ONE_DEFROST_AT_A_TIME, CHWS_BELOW_ROOM_SP. LOTO groups (CH-1, CH-2, ROOM1, ROOM2) lock their tags (OSHA 1910.147). LOTO can be *applied* (it mirrors the field), but releasing it remotely is R4.

## The 5-step write loop

1. **Freshness and liveness guard.** Every preview, commit, and approval is refused if telemetry age is over 5 s or the Sparkplug source is not ONLINE.
2. **900 s dry-run.** The twin is deep-cloned, including its RNG state, and the candidate stepper delta is applied to the clone. The gateway projects baseline and proposed trajectories at 30 s samples and checks min/max, the rolling 60 s rate limit, interlocks, and LOTO. It returns `preview_id`, `state_version`, verdict (`ok`/`warn`/`blocked`), and an advisory-only P-hint marked non-autonomous.
3. **Human confirmation.** R1–R3 need `hold_ms >= 1500`. R3 creates a pending approval: self-approval is refused, and the approval expires after 120 s.
4. **Exactly-once.** Each commit needs an `idempotency_key` and an `expected_state_version`. A repeated key returns the original result with `duplicate: true` and has no new effect. Reusing a key for a different preview is refused. Any write or LOTO change bumps `state_version`, so stale or reordered previews get `STATE_DRIFT`. Offline-queued commands older than 60 s are expired and logged, and they are never auto-sent: `reconfirmed` must be set.
5. **Read-back and receipt.** The gateway re-checks against live state, writes through the Transport, reads back, and verifies. It then appends an `EXECUTED` or `READBACK_MISMATCH` receipt: `entry_hash = sha256(prev_hash|content_hash|ts|seq)`, with `content_hash` UNIQUE for dedup.

The write API takes only `steps` (an integer from −4 to +4). No endpoint and no UI element accepts a free-typed setpoint value.

## Run

```bash
uv venv --python 3.12 /tmp/holdfast-venv && VIRTUAL_ENV=/tmp/holdfast-venv uv pip install fastapi uvicorn pydantic httpx pytest
/tmp/holdfast-venv/bin/python -m pytest -q
PYTHONPATH=sim:gateway HOLDFAST_DB=/tmp/holdfast/audit.sqlite /tmp/holdfast-venv/bin/python -m uvicorn holdfast_gateway.app:app --port 8765
cd web && npm install && NEXT_PUBLIC_GATEWAY_URL=http://127.0.0.1:8765 npm run dev   # without the env var it uses the offline demo twin
```

## Verified outputs (run 2026-12-11 on the build box)

Backend: `pytest -q`
```
47 passed, 1 warning in 1.75s
```
(The warning is a Starlette TestClient/httpx deprecation notice.) Suites: determinism, safety bounds, R4 refusal, chaos/exactly-once, R3 dual-operator, hash-chain/append-only.

Frontend (`web/`):
```
tsc --noEmit         -> exit 0
npm run lint         -> 0 problems
vitest run           -> Test Files 2 passed (2), Tests 13 passed (13)
npm run build        -> exit 0, / prerendered as static content (Next.js 16.0.10)
```

Live E2E (`scripts/e2e_smoke.py` against uvicorn on :8765, server then stopped):
```
status: age_ms=794 source=ONLINE v=1 ROOM1_SETPOINT=4.0
preview: 9f6e8c474968 4.0 -> 3.5 ok samples 31
commit: EXECUTED verified True readback 3.5 receipt 2
duplicate replay: EXECUTED duplicate True
R4 ESTOP: 403 R4_REFUSED_BY_DESIGN schema
verify-chain: {'ok': True, 'count': 3, 'head': '9dfd7cb1a84f98f1ea62772b45fd9e629374dfdf10f2c7ecaa0222dfa2655a52'}
E2E OK
```

## Limits of this MVP

- The plant is a simplified first-order thermal model, not a calibrated plant model.
- OPC UA, Modbus, and MQTT adapters are optional and lazily imported. Only the in-process transport, the Modbus register codec, and the Sparkplug state machine are covered by tests.
- Operator identity is a plain string (demo seats op-A and op-B). Real deployments need authentication (for example, OIDC) bound to the operator field.
- The web offline demo is a TypeScript port of the twin and loop. The Python gateway is the reference.
