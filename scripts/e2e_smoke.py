"""Live local E2E: preview -> commit -> read-back -> verify-chain against a running uvicorn."""
import sys
import uuid

import httpx

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765"
c = httpx.Client(base_url=base, timeout=10)
assert c.get("/api/health").json()["ok"]
st = c.get("/api/status").json()
print("status: age_ms=%s source=%s v=%s ROOM1_SETPOINT=%s" % (st["telemetry_age_ms"], st["source_status"], st["state_version"], st["tags"]["ROOM1_SETPOINT"]))
pv = c.post("/api/preview", json={"operator": "op-A", "tag": "ROOM1_SETPOINT", "steps": -1}).json()
print("preview:", pv["preview_id"], pv["from_value"], "->", pv["to_value"], pv["verdict"], "samples", len(pv["trajectory"]["proposed"]))
key = "e2e-" + uuid.uuid4().hex
body = {"operator": "op-A", "preview_id": pv["preview_id"], "idempotency_key": key, "expected_state_version": pv["state_version"], "hold_ms": 1500}
r1 = c.post("/api/commit", json=body).json()
r2 = c.post("/api/commit", json=body).json()
print("commit:", r1["status"], "verified", r1["verified"], "readback", r1["readback"], "receipt", r1["receipt"]["seq"])
print("duplicate replay:", r2["status"], "duplicate", r2["duplicate"])
after = c.get("/api/status").json()["tags"]["ROOM1_SETPOINT"]
assert after == pv["to_value"] == r1["readback"], after
r4 = c.post("/api/preview", json={"operator": "op-A", "tag": "ESTOP", "steps": 1})
print("R4 ESTOP:", r4.status_code, r4.json()["code"], r4.json()["layer"])
v = c.get("/api/audit/verify").json()
print("verify-chain:", v)
assert v["ok"] and r2["duplicate"] and r4.status_code == 403
print("E2E OK")
