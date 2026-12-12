"""Append-only, hash-chained audit receipts (SQLite default).

* Triggers abort any UPDATE or DELETE on audit_receipts.
* entry_hash = sha256(prev_hash || content_hash || ts || seq)
* content_hash = sha256(canonical JSON of event/actor/tag/payload) and is UNIQUE,
  so a duplicate delivery of the same content is deduplicated, never re-logged.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
import threading

GENESIS = "0" * 64

SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS audit_receipts (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  event TEXT NOT NULL,
  actor TEXT NOT NULL,
  tag TEXT,
  payload TEXT NOT NULL,
  content_hash TEXT NOT NULL UNIQUE,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL UNIQUE
);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_receipts
BEGIN SELECT RAISE(ABORT, 'audit_receipts is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_receipts
BEGIN SELECT RAISE(ABORT, 'audit_receipts is append-only'); END;
"""


def canonical(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str)


def sha256(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def content_hash(event: str, actor: str, tag: str | None, payload: dict) -> str:
    return sha256(canonical({"event": event, "actor": actor, "tag": tag, "payload": payload}))


def entry_hash(prev: str, chash: str, ts: float, seq: int) -> str:
    return sha256(f"{prev}|{chash}|{ts:.6f}|{seq}")


class AuditLog:
    def __init__(self, path: str = ":memory:") -> None:
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.conn.executescript(SQLITE_SCHEMA)
        self._lock = threading.Lock()

    def append(self, ts: float, event: str, actor: str, tag: str | None, payload: dict) -> dict:
        chash = content_hash(event, actor, tag, payload)
        with self._lock:
            existing = self.conn.execute("SELECT * FROM audit_receipts WHERE content_hash=?", (chash,)).fetchone()
            if existing:
                row = self._row(existing)
                row["deduplicated"] = True
                return row
            last = self.conn.execute("SELECT seq, entry_hash FROM audit_receipts ORDER BY seq DESC LIMIT 1").fetchone()
            prev = last[1] if last else GENESIS
            seq = (last[0] + 1) if last else 1
            eh = entry_hash(prev, chash, ts, seq)
            self.conn.execute(
                "INSERT INTO audit_receipts(seq, ts, event, actor, tag, payload, content_hash, prev_hash, entry_hash)"
                " VALUES (?,?,?,?,?,?,?,?,?)",
                (seq, ts, event, actor, tag, canonical(payload), chash, prev, eh),
            )
            row = self._row(self.conn.execute("SELECT * FROM audit_receipts WHERE seq=?", (seq,)).fetchone())
            row["deduplicated"] = False
            return row

    @staticmethod
    def _row(r) -> dict:
        return {"seq": r[0], "ts": r[1], "event": r[2], "actor": r[3], "tag": r[4], "payload": json.loads(r[5]),
                "content_hash": r[6], "prev_hash": r[7], "entry_hash": r[8]}

    def all(self, limit: int | None = None) -> list[dict]:
        q = "SELECT * FROM audit_receipts ORDER BY seq"
        rows = [self._row(r) for r in self.conn.execute(q).fetchall()]
        return rows[-limit:] if limit else rows

    def verify(self) -> dict:
        prev = GENESIS
        n = 0
        for r in self.conn.execute("SELECT * FROM audit_receipts ORDER BY seq").fetchall():
            row = self._row(r)
            n += 1
            ch = content_hash(row["event"], row["actor"], row["tag"], row["payload"])
            if ch != row["content_hash"]:
                return {"ok": False, "count": n, "broken_at": row["seq"], "reason": "content_hash mismatch"}
            if row["prev_hash"] != prev:
                return {"ok": False, "count": n, "broken_at": row["seq"], "reason": "prev_hash mismatch"}
            if entry_hash(prev, ch, row["ts"], row["seq"]) != row["entry_hash"]:
                return {"ok": False, "count": n, "broken_at": row["seq"], "reason": "entry_hash mismatch"}
            prev = row["entry_hash"]
        return {"ok": True, "count": n, "head": prev}
