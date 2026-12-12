import pytest

from holdfast_gateway.engine import SafetyRefusal
from holdfast_sim.adapters import SourceStatus, SparkplugStateTracker
from conftest import held_commit


def test_duplicate_deliveries_apply_once(eng):
    p = eng.preview("alice", "ROOM1_SETPOINT", -1)
    results = [held_commit(eng, p, "key-dup-00001") for _ in range(5)]
    assert results[0]["duplicate"] is False and all(r["duplicate"] for r in results[1:])
    assert eng.twin.tags["ROOM1_SETPOINT"] == 3.5
    executed = [r for r in eng.audit.all() if r["event"] == "EXECUTED"]
    assert len(executed) == 1


def test_dropped_then_retried_applies_once(eng):
    p = eng.preview("alice", "ROOM2_SETPOINT", +1)
    # first delivery "dropped" in flight after server applied it; client retries same key
    held_commit(eng, p, "key-retry-0001")
    r = held_commit(eng, p, "key-retry-0001")
    assert r["duplicate"] is True and eng.twin.tags["ROOM2_SETPOINT"] == 3.5


def test_reordered_stale_preview_rejected(eng):
    p_old = eng.preview("alice", "ROOM1_SETPOINT", -1)
    p_new = eng.preview("alice", "ROOM1_SETPOINT", +1)
    held_commit(eng, p_new, "key-new-00001")
    with pytest.raises(SafetyRefusal) as e:
        held_commit(eng, p_old, "key-old-00001")
    assert e.value.code == "STATE_DRIFT"
    assert eng.twin.tags["ROOM1_SETPOINT"] == 4.5


def test_same_preview_two_keys_only_one_effect(eng):
    p = eng.preview("alice", "ROOM1_SETPOINT", +1)
    held_commit(eng, p, "key-a-000001")
    with pytest.raises(SafetyRefusal):
        held_commit(eng, p, "key-b-000001")
    assert eng.twin.tags["ROOM1_SETPOINT"] == 4.5


def test_key_reuse_on_other_preview_refused(eng):
    p = eng.preview("alice", "ROOM1_SETPOINT", +1)
    held_commit(eng, p, "key-reuse-001")
    p2 = eng.preview("alice", "ROOM2_SETPOINT", +1)
    with pytest.raises(SafetyRefusal) as e:
        held_commit(eng, p2, "key-reuse-001")
    assert e.value.code == "IDEMPOTENCY_KEY_REUSE"


def test_stale_telemetry_blocks_writes(eng, clock):
    p = eng.preview("alice", "ROOM1_SETPOINT", -1)
    eng.telemetry_frozen = True
    clock.advance(5.5)
    with pytest.raises(SafetyRefusal) as e:
        held_commit(eng, p, "key-stale-001")
    assert e.value.code == "STALE_TELEMETRY"
    with pytest.raises(SafetyRefusal):
        eng.preview("alice", "ROOM1_SETPOINT", -1)
    assert eng.twin.tags["ROOM1_SETPOINT"] == 4.0
    assert any(r["event"] == "REFUSED_STALE" for r in eng.audit.all())


def test_exactly_5s_still_fresh(eng, clock):
    eng.telemetry_frozen = True
    clock.advance(5.0)
    eng.preview("alice", "ROOM1_SETPOINT", -1)


def test_source_offline_blocks_writes(eng):
    eng.transport.set_status(SourceStatus.OFFLINE)
    with pytest.raises(SafetyRefusal) as e:
        eng.preview("alice", "ROOM1_SETPOINT", -1)
    assert e.value.code == "STALE_TELEMETRY"


def test_offline_queue_expires_after_60s_and_never_sends(eng, clock):
    p = eng.preview("alice", "ROOM1_SETPOINT", -1)
    created = clock()
    clock.advance(61); eng.tick(1)
    with pytest.raises(SafetyRefusal) as e:
        held_commit(eng, p, "key-offq-0001", client_created_at=created, queued_offline=True, reconfirmed=True)
    assert e.value.code == "OFFLINE_COMMAND_EXPIRED"
    assert eng.twin.tags["ROOM1_SETPOINT"] == 4.0


def test_offline_queue_never_auto_sends_on_reconnect(eng, clock):
    p = eng.preview("alice", "ROOM1_SETPOINT", -1)
    created = clock()
    clock.advance(10); eng.tick(1)
    with pytest.raises(SafetyRefusal) as e:
        held_commit(eng, p, "key-offq-0002", client_created_at=created, queued_offline=True, reconfirmed=False)
    assert e.value.code == "RECONFIRM_REQUIRED"
    assert eng.twin.tags["ROOM1_SETPOINT"] == 4.0
    r = held_commit(eng, p, "key-offq-0003", client_created_at=created, queued_offline=True, reconfirmed=True)
    assert r["status"] == "EXECUTED"


def test_hold_required(eng):
    p = eng.preview("alice", "ROOM1_SETPOINT", -1)
    with pytest.raises(SafetyRefusal) as e:
        held_commit(eng, p, "key-hold-0001", hold_ms=1499)
    assert e.value.code == "HOLD_REQUIRED"


def test_sparkplug_birth_death_seq():
    t = SparkplugStateTracker()
    assert t.status == SourceStatus.OFFLINE
    assert t.on_message("NBIRTH", seq=0, bd_seq=3) == SourceStatus.ONLINE
    assert t.on_message("NDATA", seq=1) == SourceStatus.ONLINE
    assert t.on_message("NDATA", seq=3) == SourceStatus.STALE  # gap
    t.on_message("NBIRTH", seq=0, bd_seq=4)
    assert t.on_message("NDEATH", bd_seq=3) == SourceStatus.ONLINE  # stale death ignored
    assert t.on_message("NDEATH", bd_seq=4) == SourceStatus.OFFLINE


def test_modbus_codec_roundtrip():
    from holdfast_sim.adapters.modbus import decode, encode
    for tag, v in [("CHWS_SETPOINT", -2.5), ("ROOM1_SETPOINT", 4.0), ("CH1_STAGE", 3)]:
        assert decode(tag, encode(tag, v)[1]) == v
