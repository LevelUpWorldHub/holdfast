import pytest

from holdfast_gateway.engine import SafetyRefusal
from conftest import held_commit


def test_max_bound_blocks_and_never_mutates(eng):
    eng.twin.tags["ROOM1_SETPOINT"] = 10.0
    p = eng.preview("alice", "ROOM1_SETPOINT", +1)
    assert p.verdict == "blocked" and any(v.startswith("MAX_BOUND") for v in p.violations)
    with pytest.raises(SafetyRefusal) as e:
        held_commit(eng, p, "key-maxbound-1")
    assert e.value.code == "PREVIEW_BLOCKED"
    assert eng.twin.tags["ROOM1_SETPOINT"] == 10.0


def test_min_bound(eng):
    eng.twin.tags["CH1_STAGE"] = 0
    p = eng.preview("alice", "CH1_STAGE", -1)
    assert any(v.startswith("MIN_BOUND") for v in p.violations)


def test_rate_of_change_limit(eng, clock):
    p = eng.preview("alice", "CHWS_SETPOINT", -2)  # 1.0 degC == limit
    assert p.verdict != "blocked"
    held_commit(eng, p, "key-rate-0001")
    p2 = eng.preview("alice", "CHWS_SETPOINT", -1)
    assert any(v.startswith("RATE_LIMIT") for v in p2.violations)
    clock.advance(61); eng.tick(1)
    assert not eng.preview("alice", "CHWS_SETPOINT", -1).violations


def test_interlocks(eng):
    # cannot disable last chiller
    eng.twin.tags.update({"CH2_ENABLE": 0, "CH2_STAGE": 0, "CH1_STAGE": 0})
    assert any("ONE_CHILLER_MIN" in v for v in eng.preview("alice", "CH1_ENABLE", -1).violations)
    # stage requires enable
    assert any("STAGE_REQUIRES_ENABLE" in v for v in eng.preview("alice", "CH2_STAGE", +1).violations)
    # one defrost at a time
    eng.twin.tags["ROOM2_DEFROST"] = 1
    assert any("ONE_DEFROST" in v for v in eng.preview("alice", "ROOM1_DEFROST", +1).violations)
    # CHWS setpoint must stay below room setpoints
    eng.twin.tags["CHWS_SETPOINT"] = 1.5
    assert any("CHWS_BELOW_ROOM_SP" in v for v in eng.preview("alice", "CHWS_SETPOINT", +1).violations)


def test_loto_tag_never_mutated(eng):
    eng.apply_loto("CH-2", True)
    before = eng.twin.tags["CH2_STAGE"]
    p = eng.preview("alice", "CH2_STAGE", -1)
    assert any(v.startswith("LOTO_LOCKED") for v in p.violations)
    with pytest.raises(SafetyRefusal):
        held_commit(eng, p, "key-loto-0001")
    assert eng.twin.tags["CH2_STAGE"] == before


def test_loto_applied_after_preview_bumps_version(eng):
    p = eng.preview("alice", "CH2_STAGE", -1)
    eng.apply_loto("CH-2", True)
    with pytest.raises(SafetyRefusal) as e:
        held_commit(eng, p, "key-loto-0002")
    assert e.value.code == "STATE_DRIFT"
    assert eng.twin.tags["CH2_STAGE"] == 1


def test_r0_not_writable(eng):
    with pytest.raises(SafetyRefusal) as e:
        eng.preview("alice", "ROOM1_TEMP", 1)
    assert e.value.code == "READ_ONLY"


def test_readback_mismatch_detected(eng):
    p = eng.preview("alice", "ROOM1_SETPOINT", -1)
    eng.transport.drop_next_writes = 1
    r = held_commit(eng, p, "key-drop-0001")
    assert r["status"] == "READBACK_MISMATCH" and r["verified"] is False
    assert eng.twin.tags["ROOM1_SETPOINT"] == 4.0
