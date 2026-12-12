from holdfast_sim import PlantTwin


def _run(seed):
    p = PlantTwin(seed=seed)
    out = p.run(300, 10)
    p.raw_write("CH2_STAGE", 0)
    out += p.run(300, 10)
    p.raw_write("ROOM1_SETPOINT", 5.0)
    out += p.run(300, 10)
    return out


def test_same_seed_same_commands_identical():
    assert _run(11) == _run(11)


def test_different_seed_differs():
    assert _run(11) != _run(12)


def test_preview_does_not_mutate_live_state():
    p = PlantTwin(seed=3)
    p.run(60)
    before = (p.t, dict(p.tags), p._rng.getstate())
    pr = p.preview({"CH1_STAGE": 0}, 900)
    assert (p.t, dict(p.tags), p._rng.getstate()) == before
    assert len(pr["baseline"]) == 31 and pr["baseline"][-1]["t"] == p.t + 900
    assert pr["baseline"] != pr["proposed"]


def test_preview_matches_live_future():
    p = PlantTwin(seed=5)
    pr = p.preview({"CH2_STAGE": 0}, 900)
    p.raw_write("CH2_STAGE", 0)
    assert p.run(900, 30) == pr["proposed"]
