"""Optional OPC UA transport (asyncua). Imported lazily; not needed for tests."""
from __future__ import annotations

from .base import SourceStatus


class OpcUaTransport:  # pragma: no cover - needs a live server
    def __init__(self, endpoint: str, node_map: dict[str, str]) -> None:
        from asyncua.sync import Client  # optional dependency

        self.client = Client(endpoint)
        self.client.connect()
        self.node_map = node_map

    def read(self, tag: str) -> float:
        return self.client.get_node(self.node_map[tag]).read_value()

    def write(self, tag: str, value: float) -> None:
        self.client.get_node(self.node_map[tag]).write_value(value)

    def status(self) -> SourceStatus:
        return SourceStatus.ONLINE
