"""MQTT Sparkplug B birth/death state tracking.

Pure-python state machine (testable without a broker) plus an optional paho-mqtt
binding. Topic namespace: spBv1.0/<group>/<NBIRTH|NDEATH|NDATA>/<edge_node>.
"""
from __future__ import annotations

from .base import SourceStatus


class SparkplugStateTracker:
    def __init__(self) -> None:
        self.status = SourceStatus.OFFLINE
        self.bd_seq: int | None = None
        self.last_seq: int | None = None

    def on_message(self, msg_type: str, seq: int | None = None, bd_seq: int | None = None) -> SourceStatus:
        if msg_type == "NBIRTH":
            self.status, self.bd_seq, self.last_seq = SourceStatus.ONLINE, bd_seq, seq
        elif msg_type == "NDEATH":
            # A death certificate only counts if it matches the current birth's bdSeq.
            if self.bd_seq is None or bd_seq is None or bd_seq == self.bd_seq:
                self.status = SourceStatus.OFFLINE
        elif msg_type == "NDATA":
            if self.status == SourceStatus.ONLINE and seq is not None and self.last_seq is not None:
                if seq != (self.last_seq + 1) % 256:
                    self.status = SourceStatus.STALE  # gap: request rebirth, refuse writes
            self.last_seq = seq
        return self.status


def connect_mqtt(host: str, group: str, edge_node: str, tracker: SparkplugStateTracker, port: int = 1883):  # pragma: no cover - needs broker
    import paho.mqtt.client as mqtt  # optional dependency

    client = mqtt.Client()

    def _on_message(_c, _u, m):
        msg_type = m.topic.split("/")[2]
        tracker.on_message(msg_type)

    client.on_message = _on_message
    client.connect(host, port)
    client.subscribe(f"spBv1.0/{group}/+/{edge_node}")
    return client
