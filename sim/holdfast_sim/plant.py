"""Seeded, deterministic thermal-plant twin.

Two chillers (CH-1, CH-2) feed a chilled-glycol supply/return loop which serves
two cold-storage rooms. Integration is fixed-step (1 s) explicit Euler, and the
only randomness is a seeded `random.Random` used for a tiny ambient disturbance,
so the same seed + the same command sequence gives bit-identical trajectories.

`preview()` deep-clones the twin (including RNG state), applies a candidate
change to the clone and runs it forward (900 s by default) - the live twin is
never touched.
"""
from __future__ import annotations

import copy
import math
import random
from dataclasses import dataclass, field

from .tags import LOTO_GROUPS, TAGS, RiskClass

CP_GLYCOL = 3.9  # kJ/(kg K), ~30% propylene glycol
DENSITY = 1.03  # kg/L


@dataclass
class PlantParams:
    stage_capacity_kw: float = 40.0  # cooling per compressor stage
    cop: float = 3.6
    chiller_idle_kw: float = 3.0
    pump_kw: float = 7.5
    flow_lps: float = 12.0
    chws_tau_s: float = 120.0
    room_heat_capacity_kj_per_k: float = 20000.0
    room_ua_env_kw_per_k: float = 2.4
    room_coil_ua_kw_per_k: float = 22.0
    defrost_heater_kw: float = 18.0
    ambient_c: float = 24.0
    room_alarm_margin_c: float = 3.0
    chws_high_alarm_c: float = 9.0


@dataclass
class PlantTwin:
    seed: int = 42
    params: PlantParams = field(default_factory=PlantParams)
    t: float = 0.0
    tags: dict = field(default_factory=dict)
    loto: dict = field(default_factory=dict)  # group -> bool
    _rng: random.Random = field(default=None, repr=False)  # type: ignore[assignment]

    def __post_init__(self) -> None:
        if self._rng is None:
            self._rng = random.Random(self.seed)
        if not self.tags:
            self.tags = {
                "CHWS_SETPOINT": 0.0,
                "CHWS_TEMP": 0.4,
                "CHWR_TEMP": 3.0,
                "CHW_FLOW": self.params.flow_lps,
                "CH1_ENABLE": 1,
                "CH2_ENABLE": 1,
                "CH1_STAGE": 2,
                "CH2_STAGE": 1,
                "ROOM1_TEMP": 4.2,
                "ROOM1_SETPOINT": 4.0,
                "ROOM1_DEFROST": 0,
                "ROOM2_TEMP": 3.1,
                "ROOM2_SETPOINT": 3.0,
                "ROOM2_DEFROST": 0,
                "PLANT_KW": 0.0,
                # R4 tags exist on the PLC but are never remote-writable.
                "ESTOP": 0,
                "LOTO_RELEASE": 0,
                "MACHINE_START": 0,
                "SAFETY_PLC_PARAM": 0,
            }
        if not self.loto:
            self.loto = {g: False for g in LOTO_GROUPS}

    # ------------------------------------------------------------------ state
    def clone(self) -> "PlantTwin":
        return copy.deepcopy(self)

    def snapshot(self) -> dict:
        return {"t": self.t, "tags": dict(self.tags), "loto": dict(self.loto), "alarms": self.alarms()}

    def read(self, tag: str) -> float:
        return self.tags[tag]

    def raw_write(self, tag: str, value: float) -> None:
        """Low-level write used by transports. No safety logic lives here on purpose:
        the gateway owns safety. R4 tags are still hard-refused at this layer too."""
        spec = TAGS[tag]
        if spec.risk_class == RiskClass.R4:
            raise PermissionError(f"{tag} is R4 refused-by-design")
        if spec.risk_class == RiskClass.R0:
            raise PermissionError(f"{tag} is read-only telemetry")
        self.tags[tag] = value

    def loto_locked(self, tag: str) -> bool:
        return any(locked and tag in LOTO_GROUPS[g] for g, locked in self.loto.items())

    # ------------------------------------------------------------------ physics
    def cooling_capacity_kw(self) -> float:
        p = self.params
        cap = 0.0
        for i in (1, 2):
            if self.tags[f"CH{i}_ENABLE"] and not self.loto.get(f"CH-{i}"):
                cap += self.tags[f"CH{i}_STAGE"] * p.stage_capacity_kw
        return cap

    def alarms(self) -> list[str]:
        p = self.params
        out = []
        for r in (1, 2):
            if self.tags[f"ROOM{r}_TEMP"] > self.tags[f"ROOM{r}_SETPOINT"] + p.room_alarm_margin_c:
                out.append(f"ROOM{r}_HIGH_TEMP")
        if self.tags["CHWS_TEMP"] > p.chws_high_alarm_c:
            out.append("CHWS_HIGH_TEMP")
        if self.cooling_capacity_kw() <= 0:
            out.append("NO_COOLING_CAPACITY")
        return out

    def step(self, dt: float = 1.0) -> None:
        p, tg = self.params, self.tags
        ambient = p.ambient_c + 1.2 * math.sin(2 * math.pi * self.t / 3600.0) + self._rng.gauss(0.0, 0.05)
        mcp = tg["CHW_FLOW"] * DENSITY * CP_GLYCOL  # kW/K
        load = 0.0
        for r in (1, 2):
            temp, sp = tg[f"ROOM{r}_TEMP"], tg[f"ROOM{r}_SETPOINT"]
            q_env = p.room_ua_env_kw_per_k * (ambient - temp)
            if tg[f"ROOM{r}_DEFROST"]:
                valve, q_heater = 0.0, p.defrost_heater_kw
            else:
                valve, q_heater = min(1.0, max(0.0, 0.35 + 0.9 * (temp - sp))), 0.0
            q_coil = p.room_coil_ua_kw_per_k * valve * max(0.0, temp - tg["CHWS_TEMP"])
            load += q_coil
            tg[f"ROOM{r}_TEMP"] = temp + (q_env + q_heater - q_coil) * dt / p.room_heat_capacity_kj_per_k
        chwr = tg["CHWS_TEMP"] + load / mcp
        cap = self.cooling_capacity_kw()
        q_ch = min(cap, max(0.0, mcp * (chwr - tg["CHWS_SETPOINT"])))
        target_chws = chwr - q_ch / mcp
        tg["CHWS_TEMP"] = tg["CHWS_TEMP"] + (target_chws - tg["CHWS_TEMP"]) * dt / p.chws_tau_s
        tg["CHWR_TEMP"] = chwr
        enabled = sum(1 for i in (1, 2) if tg[f"CH{i}_ENABLE"])
        tg["PLANT_KW"] = q_ch / p.cop + p.pump_kw + enabled * p.chiller_idle_kw
        self.t += dt

    def run(self, seconds: int, sample_every: int = 30) -> list[dict]:
        """Advance `seconds` ticks, returning samples (including t0)."""
        samples = [self._sample()]
        for i in range(1, seconds + 1):
            self.step(1.0)
            if i % sample_every == 0:
                samples.append(self._sample())
        return samples

    def _sample(self) -> dict:
        tg = self.tags
        return {
            "t": round(self.t, 3),
            "CHWS_TEMP": round(tg["CHWS_TEMP"], 4),
            "CHWR_TEMP": round(tg["CHWR_TEMP"], 4),
            "ROOM1_TEMP": round(tg["ROOM1_TEMP"], 4),
            "ROOM2_TEMP": round(tg["ROOM2_TEMP"], 4),
            "PLANT_KW": round(tg["PLANT_KW"], 3),
            "alarms": self.alarms(),
        }

    # ------------------------------------------------------------------ preview
    def preview(self, changes: dict[str, float] | None = None, horizon_s: int = 900,
                sample_every: int = 30) -> dict:
        """Deterministic dry-run on a deep clone. The live twin is never mutated.

        Returns baseline and proposed trajectories over `horizon_s` seconds. A 900 s
        horizon runs in well under a second, i.e. far faster than 60x real time."""
        base = self.clone()
        prop = self.clone()
        for tag, val in (changes or {}).items():
            prop.raw_write(tag, val)
        return {
            "horizon_s": horizon_s,
            "baseline": base.run(horizon_s, sample_every),
            "proposed": prop.run(horizon_s, sample_every),
        }
