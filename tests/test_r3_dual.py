import pytest

from holdfast_gateway.engine import SafetyRefusal
from conftest import held_commit


def _r3(eng):
    eng.twin.tags["CH2_STAGE"] = 0
    p = eng.preview("alice", "CH2_ENABLE", -1)
    assert p.risk_class == "R3" and p.verdict != "blocked", p.violations
    r = held_commit(eng, p, "key-r3-000001")
    assert r["status"] == "PENDING_APPROVAL"
    assert eng.twin.tags["CH2_ENABLE"] == 1
    return r["approval_id"]


def test_no_self_approval(eng):
    aid = _r3(eng)
    with pytest.raises(SafetyRefusal) as e:
        eng.approve("alice", aid, 1500)
    assert e.value.code == "SELF_APPROVAL"
    assert eng.twin.tags["CH2_ENABLE"] == 1


def test_second_operator_within_window(eng, clock):
    aid = _r3(eng)
    clock.advance(119); eng.tick(1)
    r = eng.approve("bob", aid, 1500)
    assert r["status"] == "EXECUTED" and eng.twin.tags["CH2_ENABLE"] == 0
    assert r["receipt"]["payload"]["approver"] == "bob"
    with pytest.raises(SafetyRefusal):
        eng.approve("carol", aid, 1500)


def test_expires_after_120s(eng, clock):
    aid = _r3(eng)
    clock.advance(121); eng.tick(1)
    with pytest.raises(SafetyRefusal) as e:
        eng.approve("bob", aid, 1500)
    assert e.value.code == "APPROVAL_EXPIRED"
    assert eng.twin.tags["CH2_ENABLE"] == 1


def test_duplicate_r3_commit_does_not_create_second_approval(eng):
    eng.twin.tags["CH2_STAGE"] = 0
    p = eng.preview("alice", "CH2_ENABLE", -1)
    a = held_commit(eng, p, "key-r3-dup001")
    b = held_commit(eng, p, "key-r3-dup001")
    assert b["duplicate"] and a["approval_id"] == b["approval_id"] and len(eng.approvals) == 1
