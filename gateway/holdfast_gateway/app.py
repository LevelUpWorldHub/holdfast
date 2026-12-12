"""FastAPI surface over the Engine."""
from __future__ import annotations

import asyncio
import os
import time
import uuid
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from holdfast_sim import R4_TAGS, TAGS, WRITABLE_TAGS
from holdfast_sim.adapters import SourceStatus

from .engine import MAX_STEPS_PER_COMMAND, Engine, SafetyRefusal


class R4SchemaRefusal(ValueError):
    pass


def _tag_validator(v: str) -> str:
    if v in R4_TAGS:
        raise R4SchemaRefusal(f"R4_REFUSED_BY_DESIGN:{v}")
    if v not in WRITABLE_TAGS:
        raise ValueError(f"{v} is not a writable tag")
    return v


class PreviewIn(BaseModel):
    operator: str = Field(min_length=1, max_length=64)
    tag: str
    # Stepper only: there is no free-typed value field anywhere in the write API.
    steps: int = Field(ge=-MAX_STEPS_PER_COMMAND, le=MAX_STEPS_PER_COMMAND)

    _v = field_validator("tag")(classmethod(lambda cls, v: _tag_validator(v)))


class CommitIn(BaseModel):
    operator: str = Field(min_length=1, max_length=64)
    preview_id: str
    idempotency_key: str = Field(min_length=8, max_length=128)
    expected_state_version: int
    hold_ms: int = Field(ge=0)
    client_created_at: float | None = None
    queued_offline: bool = False
    reconfirmed: bool = False


class ApproveIn(BaseModel):
    approver: str = Field(min_length=1, max_length=64)
    hold_ms: int = Field(ge=0)


class ChaosIn(BaseModel):
    action: str  # stale | fresh | offline | online | loto | loto_clear | drop_write
    group: str | None = None


def build_app(engine: Engine | None = None, realtime: bool = True) -> FastAPI:
    eng = engine or Engine(seed=int(os.getenv("HOLDFAST_SEED", "42")), audit_path=os.getenv("HOLDFAST_DB", ":memory:"))

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        task = None
        if realtime:
            async def loop():
                while True:
                    await asyncio.sleep(1.0)
                    eng.tick(1)
            task = asyncio.create_task(loop())
        yield
        if task:
            task.cancel()

    app = FastAPI(title="Holdfast gateway", version="0.1.0", lifespan=lifespan)
    app.state.engine = eng
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

    @app.exception_handler(SafetyRefusal)
    async def _refusal(_r: Request, exc: SafetyRefusal):
        return JSONResponse(status_code=exc.http_status, content={"refused": True, **exc.to_dict()})

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError):
        for err in exc.errors():
            msg = str(err.get("msg", ""))
            if "R4_REFUSED_BY_DESIGN" in msg:
                tag = msg.split("R4_REFUSED_BY_DESIGN:")[-1]
                body: Any = err.get("input")
                operator = "unknown"
                try:
                    operator = (await request.json()).get("operator", "unknown")
                except Exception:  # noqa: BLE001
                    pass
                ref = eng.refuse_r4(operator, tag, "schema", {"input": body})
                return JSONResponse(status_code=403, content={"refused": True, **ref.to_dict()})
        return JSONResponse(status_code=422, content={"refused": True, "code": "SCHEMA", "detail": exc.errors()})

    @app.get("/api/health")
    def health():
        return {"ok": True, "time": time.time()}

    @app.get("/api/tags")
    def tags():
        return [s.to_dict() for s in TAGS.values()]

    @app.get("/api/status")
    def status():
        return eng.status()

    @app.post("/api/preview")
    def preview(body: PreviewIn):
        p = eng.preview(body.operator, body.tag, body.steps)
        return {"preview_id": p.preview_id, "state_version": p.state_version, "tag": p.tag, "steps": p.steps,
                "from_value": p.from_value, "to_value": p.to_value, "risk_class": p.risk_class, "verdict": p.verdict,
                "violations": p.violations, "warnings": p.warnings, "trajectory": p.trajectory,
                "advisory": p.advisory, "created_at": p.created_at}

    @app.post("/api/commit")
    def commit(body: CommitIn):
        return eng.commit(body.operator, body.preview_id, body.idempotency_key, body.expected_state_version,
                          body.hold_ms, body.client_created_at, body.queued_offline, body.reconfirmed)

    @app.post("/api/approvals/{approval_id}/approve")
    def approve(approval_id: str, body: ApproveIn):
        return eng.approve(body.approver, approval_id, body.hold_ms)

    @app.get("/api/approvals")
    def approvals():
        return [vars(a) for a in eng.approvals.values()]

    @app.get("/api/audit")
    def audit(limit: int = 50):
        return eng.audit.all(limit)

    @app.get("/api/audit/verify")
    def verify():
        return eng.audit.verify()

    @app.post("/api/chaos")
    def chaos(body: ChaosIn):
        a = body.action
        if a == "stale":
            eng.telemetry_frozen = True
            eng.last_telemetry_at = eng.clock() - 6.0
        elif a == "fresh":
            eng.telemetry_frozen = False
            eng.last_telemetry_at = eng.clock()
        elif a == "offline":
            eng.transport.set_status(SourceStatus.OFFLINE)
        elif a == "online":
            eng.transport.set_status(SourceStatus.ONLINE)
        elif a == "loto":
            eng.apply_loto(body.group or "CH-2", True)
        elif a == "loto_clear":
            eng.field_clear_loto(body.group or "CH-2", "field-tech-onsite")
        elif a == "drop_write":
            eng.transport.drop_next_writes = 1
        else:
            raise SafetyRefusal("UNKNOWN_CHAOS", a, 422)
        return {"ok": True, "action": a, "nonce": uuid.uuid4().hex[:6]}

    return app


app = build_app()
