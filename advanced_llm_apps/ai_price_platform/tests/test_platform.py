"""Tests AiPrice — critères d'acceptation du prototype.

Lancement : `pytest -q` depuis ce dossier.
Chaque test correspond à un critère de la section 7 du cahier des charges :
exactitude des données, isolation simulation/production, RBAC, kill switch,
gouvernance des approbations, cohérence des KPI entre modules.
"""
from __future__ import annotations

import itertools

import pytest
from fastapi.testclient import TestClient

from server import analytics, db
from server.app import app
from server.seed import seed

_counter = itertools.count()


@pytest.fixture(scope="session", autouse=True)
def _seeded():
    seed(force=True)
    db.set_state("current_user", "us_admin")
    db.set_state("env", "prod")
    db.set_state("kill_switch", "off")
    yield


@pytest.fixture()
def client():
    with TestClient(app) as c:
        c.post("/api/user", json={"user_id": "us_admin"})
        db.set_state("env", "prod")
        db.set_state("kill_switch", "off")
        yield c


def H(env="prod"):
    return {"X-AiPrice-Env": env}


# --------------------------------------------------------------- exactitude
def test_revenue_matches_raw_orders(client):
    """Le CA net du dashboard doit égaler exactement la somme des commandes en base."""
    f = analytics.Filters(env="prod", period="30d")
    start, end, _, _ = f.range
    k = analytics.kpis(f)
    raw = db.query_one(
        "SELECT COALESCE(SUM(gross-discount-refunds),0) v, COUNT(*) n FROM orders "
        "WHERE env='prod' AND substr(created_at,1,10) BETWEEN ? AND ?",
        (start.isoformat(), end.isoformat()))
    assert round(k["revenue_net"]["value"], 2) == round(raw["v"], 2)
    assert k["orders"]["value"] == raw["n"]


def test_kpis_identical_across_modules(client):
    """Même chiffre entre dashboard, analytique et assistant (source unique)."""
    dash = client.get("/api/dashboard?period=30d", headers=H()).json()
    ana = client.get("/api/analytics/store?period=30d", headers=H()).json()
    assert dash["kpis"]["revenue_net"]["value"] == ana["totals"]["revenue_net"]
    assert round(sum(s["revenue"] for s in ana["rows"]), 2) == round(ana["totals"]["revenue_net"], 2)
    ask = client.post("/api/analyst/ask", json={"question": "Quel est mon chiffre d'affaires ?"},
                      headers=H()).json()
    assert str(round(dash["kpis"]["revenue_net"]["value"]))[:3] in ask["answer"].replace(" ", "").replace(",", "")


def test_margin_and_pl_consistency(client):
    pl = client.get("/api/finance/pl?period=30d", headers=H()).json()["pl"]
    totals = pl["totals"]
    assert round(totals["gross_profit"], 2) == round(totals["revenue_net"] - totals["cogs"], 2)
    ebitda_line = [l for l in pl["lines"] if l["kind"] == "total"][0]
    assert round(ebitda_line["amount"], 2) == round(pl["ebitda"], 2)


def test_series_sum_matches_period(client):
    d = client.get("/api/dashboard?period=7d", headers=H()).json()
    total = sum(p["value"] for p in d["series"]["current"])
    assert round(total, 2) == round(d["kpis"]["revenue_net"]["value"], 2)


# --------------------------------------------------------------- isolation
def test_sim_and_prod_never_mix(client):
    prod = client.get("/api/dashboard?period=30d", headers=H("prod")).json()
    sim = client.get("/api/dashboard?period=30d", headers=H("sim")).json()
    assert prod["kpis"]["revenue_net"]["value"] != sim["kpis"]["revenue_net"]["value"]
    sim_stores = {s["key"] for s in sim["stores"]}
    prod_stores = {s["key"] for s in prod["stores"]}
    assert sim_stores.isdisjoint(prod_stores)
    assert all(k.startswith("st_sim") for k in sim_stores)


def test_invalid_env_rejected(client):
    assert client.get("/api/kpis", headers=H("staging")).status_code == 400


def test_env_switch_requires_permission(client):
    client.post("/api/user", json={"user_id": "us_viewer"})
    assert client.post("/api/env", json={"env": "sim"}).status_code == 403
    client.post("/api/user", json={"user_id": "us_owner"})
    assert client.post("/api/env", json={"env": "sim"}).status_code == 200
    assert client.post("/api/env", json={"env": "prod"}).status_code == 200


# --------------------------------------------------------------- RBAC
@pytest.mark.parametrize("user,allowed", [
    ("us_owner", True), ("us_admin", True), ("us_manager", True),
    ("us_analyst", False), ("us_ops", False), ("us_viewer", False),
])
def test_kill_switch_permissions(client, user, allowed):
    client.post("/api/user", json={"user_id": user})
    r = client.post("/api/kill-switch", json={"on": True, "confirm": "ARRÊTER"})
    assert (r.status_code == 200) is allowed
    if allowed:
        client.post("/api/kill-switch", json={"on": False})


def test_viewer_cannot_but_can_read(client):
    client.post("/api/user", json={"user_id": "us_viewer"})
    assert client.get("/api/dashboard", headers=H()).status_code == 200
    assert client.patch("/api/stores/st_oak_fr", json={"status": "active"}).status_code == 403
    assert client.post("/api/approvals/ap_1_prod/decide", json={"decision": "approve"}).status_code == 403


def test_denied_action_is_audited(client):
    client.post("/api/user", json={"user_id": "us_analyst"})
    client.post("/api/kill-switch", json={"on": True, "confirm": "ARRÊTER"})
    client.post("/api/user", json={"user_id": "us_admin"})
    entries = client.get("/api/audit?limit=20", headers=H()).json()["entries"]
    assert any(e["action"] == "rbac.denied" for e in entries)


# --------------------------------------------------------------- kill switch
def test_kill_switch_blocks_execution(client):
    agents = client.get("/api/agents", headers=H()).json()["agents"]
    active = [a for a in agents if a["status"] == "active"][0]
    client.post("/api/kill-switch", json={"on": True, "reason": "test", "confirm": "ARRÊTER"})
    r = client.post(f"/api/agents/{active['id']}/run", json={})
    assert r.status_code == 423
    missions = client.get("/api/missions", headers=H()).json()["missions"]
    assert client.post(f"/api/missions/{missions[0]['id']}/start", json={}).status_code == 423
    client.post("/api/kill-switch", json={"on": False})
    assert client.post(f"/api/agents/{active['id']}/run", json={}).status_code == 200


def test_kill_switch_requires_confirmation(client):
    client.post("/api/user", json={"user_id": "us_owner"})
    assert client.post("/api/kill-switch", json={"on": True}).status_code == 400
    assert client.post("/api/kill-switch", json={"on": True, "confirm": "stop"}).status_code == 400


# --------------------------------------------------------------- gouvernance
def test_high_priority_mission_needs_approval(client):
    r = client.post("/api/missions", json={
        "title": "Mission à fort impact", "objective": "Tester la gouvernance",
        "priority": "high", "token_budget": 150000}).json()
    assert r["status"] == "awaiting_approval"
    pending = [a for a in client.get("/api/approvals", headers=H()).json()["approvals"]
               if a["status"] == "pending" and a["params"].get("mission_id") == r["id"]]
    assert pending, "une demande d'approbation doit être créée"
    ok = client.post(f"/api/approvals/{pending[0]['id']}/decide",
                     json={"decision": "approve", "note": "go", "actor": "us_admin"})
    assert ok.json()["status"] == "approved"
    missions = {m["id"]: m for m in client.get("/api/missions", headers=H()).json()["missions"]}
    assert missions[r["id"]]["status"] == "running"


def test_reject_requires_motive(client):
    pending = [a for a in client.get("/api/approvals", headers=H()).json()["approvals"]
               if a["status"] == "pending"]
    if not pending:
        pytest.skip("aucune demande en attente")
    r = client.post(f"/api/approvals/{pending[0]['id']}/decide", json={"decision": "reject"})
    assert r.status_code == 400


def test_approval_cannot_be_replayed(client):
    pending = [a for a in client.get("/api/approvals", headers=H()).json()["approvals"]
               if a["status"] == "pending"]
    if not pending:
        pytest.skip("aucune demande en attente")
    aid = pending[0]["id"]
    assert client.post(f"/api/approvals/{aid}/decide", json={"decision": "approve"}).status_code == 200
    assert client.post(f"/api/approvals/{aid}/decide", json={"decision": "approve"}).status_code == 409


# --------------------------------------------------------------- analyste IA
@pytest.mark.parametrize("question", [
    "Pourquoi le CA a-t-il baissé cette semaine ?",
    "Quel magasin est le plus rentable ?",
    "Quel est le ROAS par plateforme ?",
    "Prévision de CA sur 2 semaines",
    "Quels stocks sont à risque ?",
    "Quelle est ma marge et mon EBITDA ?",
])
def test_analyst_answers_with_sources(client, question):
    r = client.post("/api/analyst/ask", json={"question": question}, headers=H()).json()
    assert len(r["answer"]) > 80
    assert r["sources"], "chaque réponse doit citer ses sources"
    assert r["guardrail"]
    assert "**" in r["answer"] or "€" in r["answer"]


def test_analyst_decline_cites_root_cause(client):
    r = client.post("/api/analyst/ask", json={"question": "Pourquoi le CA baisse ?"}, headers=H()).json()
    if r["intent"] == "decline":
        assert "Google" in r["answer"] or "baisse" in r["answer"].lower()


# --------------------------------------------------------------- workflows
def test_workflow_simulation_never_requires_approval(client):
    wf = client.get("/api/workflows", headers=H()).json()["workflows"][0]
    r = client.post(f"/api/workflows/{wf['id']}/run", json={"simulate": True}).json()
    assert r["status"] != "waiting_approval"
    assert all(n["status"] != "waiting" for n in r["log"])


def test_workflow_real_run_stops_at_approval(client):
    wf = client.get("/api/workflows", headers=H()).json()["workflows"][0]
    r = client.post(f"/api/workflows/{wf['id']}/run", json={"simulate": False}).json()
    assert any(n["status"] == "waiting" for n in r["log"]) or r["status"] == "failed"


# --------------------------------------------------------------- divers
def test_forecast_shape(client):
    d = client.get("/api/analytics/store?period=30d", headers=H()).json()
    fc = d["forecast"]["forecast"]
    assert len(fc) == 14
    assert all(p["low"] <= p["value"] <= p["high"] for p in fc)


def test_pareto_consistent(client):
    d = client.get("/api/analytics/product?period=30d", headers=H()).json()
    items = d["pareto"]["items"]
    assert items[-1]["cum_share_pct"] <= 100.5
    assert items[0]["cum_share_pct"] <= 100


def test_meta_exposes_contract(client):
    m = client.get("/api/meta", headers=H()).json()
    for key in ("env", "stores", "brands", "periods", "permissions", "kill_switch"):
        assert key in m
    assert "dashboard" in m["permissions"]["manager"]
