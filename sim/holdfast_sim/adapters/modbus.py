"""Optional Modbus TCP transport (pymodbus). Holding registers, int16 x scale."""
from __future__ import annotations

from .base import SourceStatus

REGISTER_MAP: dict[str, tuple[int, float]] = {
    "CHWS_SETPOINT": (40001, 10.0), "ROOM1_SETPOINT": (40002, 10.0), "ROOM2_SETPOINT": (40003, 10.0),
    "CH1_STAGE": (40004, 1.0), "CH2_STAGE": (40005, 1.0), "CH1_ENABLE": (40006, 1.0), "CH2_ENABLE": (40007, 1.0),
    "ROOM1_DEFROST": (40008, 1.0), "ROOM2_DEFROST": (40009, 1.0),
}


def encode(tag: str, value: float) -> tuple[int, int]:
    addr, scale = REGISTER_MAP[tag]
    return addr - 40001, int(round(value * scale)) & 0xFFFF


def decode(tag: str, raw: int) -> float:
    _, scale = REGISTER_MAP[tag]
    if raw >= 0x8000:
        raw -= 0x10000
    return raw / scale


class ModbusTransport:  # pragma: no cover - needs a live server
    def __init__(self, host: str, port: int = 502) -> None:
        from pymodbus.client import ModbusTcpClient  # optional dependency

        self.client = ModbusTcpClient(host, port=port)
        self.client.connect()

    def read(self, tag: str) -> float:
        off, _ = encode(tag, 0)
        return decode(tag, self.client.read_holding_registers(off, count=1).registers[0])

    def write(self, tag: str, value: float) -> None:
        off, raw = encode(tag, value)
        self.client.write_register(off, raw)

    def status(self) -> SourceStatus:
        return SourceStatus.ONLINE if self.client.connected else SourceStatus.OFFLINE
