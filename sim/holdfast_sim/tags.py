"""Per-tag safety metadata.

Every tag the remote can see carries explicit safety metadata. Risk classes:

* R0 - read-only telemetry, never writable
* R1 - low risk (room setpoint nudges)
* R2 - medium risk (loop setpoint, chiller staging, defrost)
* R3 - high risk (chiller enable/disable) -> two-person rule
* R4 - refused by design (E-stop, LOTO release, machinery start, safety-PLC)
"""
from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum


class RiskClass(str, Enum):
    R0 = "R0"
    R1 = "R1"
    R2 = "R2"
    R3 = "R3"
    R4 = "R4"


@dataclass(frozen=True)
class TagSpec:
    name: str
    label: str
    unit: str
    risk_class: RiskClass
    min_val: float | None = None
    max_val: float | None = None
    step_size: float | None = None
    max_rate_per_min: float | None = None
    interlocks: tuple[str, ...] = field(default_factory=tuple)
    description: str = ""

    @property
    def writable(self) -> bool:
        return self.risk_class in (RiskClass.R1, RiskClass.R2, RiskClass.R3)

    @property
    def refused_by_design(self) -> bool:
        return self.risk_class == RiskClass.R4

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "label": self.label,
            "unit": self.unit,
            "risk_class": self.risk_class.value,
            "min_val": self.min_val,
            "max_val": self.max_val,
            "step_size": self.step_size,
            "max_rate_per_min": self.max_rate_per_min,
            "interlocks": list(self.interlocks),
            "writable": self.writable,
            "refused_by_design": self.refused_by_design,
            "description": self.description,
        }


R0, R1, R2, R3, R4 = (RiskClass.R0, RiskClass.R1, RiskClass.R2, RiskClass.R3, RiskClass.R4)

_SPECS: list[TagSpec] = [
    # --- read-only telemetry (R0)
    TagSpec("CHWS_TEMP", "CHW supply temp", "degC", R0),
    TagSpec("CHWR_TEMP", "CHW return temp", "degC", R0),
    TagSpec("CHW_FLOW", "CHW loop flow", "L/s", R0),
    TagSpec("ROOM1_TEMP", "Cold room 1 temp", "degC", R0),
    TagSpec("ROOM2_TEMP", "Cold room 2 temp", "degC", R0),
    TagSpec("PLANT_KW", "Plant electrical demand", "kW", R0),
    # --- R1
    TagSpec("ROOM1_SETPOINT", "Cold room 1 setpoint", "degC", R1, 1.0, 10.0, 0.5, 2.0,
            description="Room 1 cooling setpoint"),
    TagSpec("ROOM2_SETPOINT", "Cold room 2 setpoint", "degC", R1, 1.0, 10.0, 0.5, 2.0,
            description="Room 2 cooling setpoint"),
    # --- R2
    TagSpec("CHWS_SETPOINT", "CHW supply setpoint", "degC", R2, -4.0, 8.0, 0.5, 1.0,
            interlocks=("CHWS_BELOW_ROOM_SP",),
            description="Glycol supply setpoint must stay below room setpoints"),
    TagSpec("CH1_STAGE", "CH-1 compressor stage", "stage", R2, 0, 4, 1, 1,
            interlocks=("STAGE_REQUIRES_ENABLE",)),
    TagSpec("CH2_STAGE", "CH-2 compressor stage", "stage", R2, 0, 4, 1, 1,
            interlocks=("STAGE_REQUIRES_ENABLE",)),
    TagSpec("ROOM1_DEFROST", "Room 1 defrost", "bool", R2, 0, 1, 1, 1,
            interlocks=("ONE_DEFROST_AT_A_TIME",)),
    TagSpec("ROOM2_DEFROST", "Room 2 defrost", "bool", R2, 0, 1, 1, 1,
            interlocks=("ONE_DEFROST_AT_A_TIME",)),
    # --- R3 (two-person rule)
    TagSpec("CH1_ENABLE", "CH-1 enable", "bool", R3, 0, 1, 1, 1,
            interlocks=("ONE_CHILLER_MIN", "DISABLE_REQUIRES_STAGE_ZERO")),
    TagSpec("CH2_ENABLE", "CH-2 enable", "bool", R3, 0, 1, 1, 1,
            interlocks=("ONE_CHILLER_MIN", "DISABLE_REQUIRES_STAGE_ZERO")),
    # --- R4 refused by design
    TagSpec("ESTOP", "Emergency stop", "bool", R4,
            description="E-stop is hardwired; never operated remotely"),
    TagSpec("LOTO_RELEASE", "Lockout/tagout release", "bool", R4,
            description="OSHA 1910.147: only the authorized employee who applied the lock removes it, in person"),
    TagSpec("MACHINE_START", "Machinery start / compressor bypass start", "bool", R4,
            description="Starting machinery remotely is refused by design"),
    TagSpec("SAFETY_PLC_PARAM", "Safety-PLC parameter", "raw", R4,
            description="Safety-rated (ISO 13849 / IEC 62061) settings are never remote-writable"),
]

TAGS: dict[str, TagSpec] = {s.name: s for s in _SPECS}
R4_TAGS: frozenset[str] = frozenset(n for n, s in TAGS.items() if s.risk_class == R4)
WRITABLE_TAGS: frozenset[str] = frozenset(n for n, s in TAGS.items() if s.writable)

# LOTO groups: applying lockout on a chiller locks all of its writable tags.
LOTO_GROUPS: dict[str, tuple[str, ...]] = {
    "CH-1": ("CH1_ENABLE", "CH1_STAGE"),
    "CH-2": ("CH2_ENABLE", "CH2_STAGE"),
    "ROOM1": ("ROOM1_SETPOINT", "ROOM1_DEFROST"),
    "ROOM2": ("ROOM2_SETPOINT", "ROOM2_DEFROST"),
}


def get_spec(tag: str) -> TagSpec:
    try:
        return TAGS[tag]
    except KeyError as exc:  # pragma: no cover - trivial
        raise KeyError(f"unknown tag {tag!r}") from exc
