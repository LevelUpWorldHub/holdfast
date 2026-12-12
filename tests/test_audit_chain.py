import sqlite3

import pytest

from holdfast_gateway.audit import AuditLog
from conftest import held_commit


def test_triggers_block_update_and_delete(eng, tmp_path):
    p = eng.preview("alice", "ROOM1_SETPOINT", -1)
    held_commit(eng, p, "key-chain-001")
    with pytest.raises(sqlite3.DatabaseError, match="append-only"):
        eng.audit.conn.execute("UPDATE audit_receipts SET actor='mallory' WHERE seq=1")
    with pytest.raises(sqlite3.DatabaseError, match="append-only"):
        eng.audit.conn.execute("DELETE FROM audit_receipts")
    assert eng.audit.verify()["ok"]


def test_chain_verifier_detects_tamper(tmp_path):
    log = AuditLog(str(tmp_path / "a.sqlite"))
    for i in range(5):
        log.append(100.0 + i, "EXECUTED", "alice", "ROOM1_SETPOINT", {"i": i})
    assert log.verify() == {"ok": True, "count": 5, "head": log.all()[-1]["entry_hash"]}
    # attacker with raw DB access drops the trigger and edits a row
    log.conn.execute("DROP TRIGGER audit_no_update")
    log.conn.execute("UPDATE audit_receipts SET payload='{\"i\":99}' WHERE seq=3")
    v = log.verify()
    assert v["ok"] is False and v["broken_at"] == 3


def test_chain_detects_rehash_forgery(tmp_path):
    from holdfast_gateway.audit import content_hash
    log = AuditLog(str(tmp_path / "b.sqlite"))
    for i in range(4):
        log.append(100.0 + i, "EXECUTED", "alice", None, {"i": i})
    log.conn.execute("DROP TRIGGER audit_no_update")
    ch = content_hash("EXECUTED", "mallory", None, {"i": 1})
    log.conn.execute("UPDATE audit_receipts SET actor='mallory', content_hash=? WHERE seq=2", (ch,))
    v = log.verify()
    assert v["ok"] is False and v["broken_at"] == 2


def test_content_hash_dedup():
    log = AuditLog()
    a = log.append(1.0, "EXECUTED", "alice", "X", {"k": 1})
    b = log.append(2.0, "EXECUTED", "alice", "X", {"k": 1})
    assert b["deduplicated"] and a["seq"] == b["seq"] and len(log.all()) == 1
