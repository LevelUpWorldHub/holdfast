from __future__ import annotations

from enum import Enum
from typing import Protocol


class SourceStatus(str, Enum):
    ONLINE = "ONLINE"    # Sparkplug NBIRTH seen, seq contiguous
    OFFLINE = "OFFLINE"  # NDEATH / LWT seen
    STALE = "STALE"      # seq gap or rebirth pending


class Transport(Protocol):
    """Protocol adapter abstraction. The gateway only ever talks to a Transport."""

    def read(self, tag: str) -> float: ...
    def write(self, tag: str, value: float) -> None: ...
    def status(self) -> SourceStatus: ...
