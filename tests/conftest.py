import pytest

from holdfast_gateway.engine import Engine, FakeClock


@pytest.fixture
def clock():
    return FakeClock()


@pytest.fixture
def eng(clock):
    e = Engine(seed=7, clock=clock)
    e.tick(5)
    return e


def held_commit(eng, preview, key, operator="alice", hold_ms=1500, **kw):
    return eng.commit(operator, preview.preview_id, key, preview.state_version, hold_ms, **kw)
