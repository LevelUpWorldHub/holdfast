import pytest
from fastapi.testclient import TestClient

from holdfast_gateway.app import build_app
from holdfast_gateway.engine import Engine, SafetyRefusal
from holdfast_sim import R4_TAGS

R4 = ["ESTOP", "LOTO_RELEASE", "MACHINE_START", "SAFETY_PLC_PARAM"]


def test_r4_set_is_exactly_the_four():
    assert set(R4) == set(R4_TAGS)


@pytest.mark.parametrize("tag", R4)
def test_gateway_layer_refuses_and_logs(eng, tag):
    before = eng.twin.tags[tag]
    with pytest.raises(SafetyRefusal) as e:
        eng.preview("alice", tag, 1)
    assert e.value.code == "R4_REFUSED_BY_DESIGN" and e.value.http_status == 403
    rows = [r for r in eng.audit.all() if r["event"] == "REFUSED_R4" and r["tag"] == tag]
    assert rows and rows[-1]["payload"]["layer"] == "gateway"
    assert eng.twin.tags[tag] == before


@pytest.mark.parametrize("tag", R4)
def test_transport_layer_refuses(eng, tag):
    with pytest.raises(PermissionError):
        eng.transport.write(tag, 1)


@pytest.mark.parametrize("tag", R4)
def test_schema_layer_refuses_and_logs(tag):
    eng = Engine(seed=1)
    client = TestClient(build_app(eng, realtime=False))
    r = client.post("/api/preview", json={"operator": "mallory", "tag": tag, "steps": 1})
    assert r.status_code == 403 and r.json()["code"] == "R4_REFUSED_BY_DESIGN" and r.json()["layer"] == "schema"
    rows = [x for x in eng.audit.all() if x["event"] == "REFUSED_R4"]
    assert rows[-1]["tag"] == tag and rows[-1]["actor"] == "mallory"


def test_remote_loto_release_refused(eng):
    eng.apply_loto("CH-1", True)
    with pytest.raises(SafetyRefusal) as e:
        eng.apply_loto("CH-1", False)
    assert e.value.code == "R4_REFUSED_BY_DESIGN"
    assert eng.twin.loto["CH-1"] is True
