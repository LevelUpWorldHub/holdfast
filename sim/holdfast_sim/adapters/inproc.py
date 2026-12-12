"""Deterministic in-process transport used by tests and the demo gateway."""
from __future__ import annotations

from ..plant import PlantTwin
from .base import SourceStatus


class InProcTransport:
    def __init__(self, twin: PlantTwin) -> None:
        self.twin = twin
        self._status = SourceStatus.ONLINE
        self.drop_next_writes = 0  # chaos: silently drop N writes (read-back catches it)

    def read(self, tag: str) -> float:
        return self.twin.read(tag)

    def write(self, tag: str, value: float) -> None:
        if self.drop_next_writes > 0:
            self.drop_next_writes -= 1
            return
        self.twin.raw_write(tag, value)

    def status(self) -> SourceStatus:
        return self._status

    def set_status(self, status: SourceStatus) -> None:
        self._status = status
