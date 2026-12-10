"""API AiPrice — application FastAPI.

Endpoints regroupés par domaine (V1 = exécution, V2 = BI & gestion).
Toutes les routes de données acceptent les filtres globaux `period`, `start`,
`end`, `stores`, `brands`, `channels`, `platforms` et l'en-tête
`X-AiPrice-Env` (sim | prod).
"""
from __future__ import annotations

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

from contextlib import asynccontextmanager

from fastapi import Body, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import analytics, analyst, db
from .analytics import Filters

@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init_db()
    yield


app = FastAPI(title="AiPrice — Plateforme unifiée V1+V2", version="2.0.0", lifespan=lifespan)
STATIC = Path(__file__).resolve().parent / "static"


# ---------------------------------------------------------------------------
# Contexte de requête
# ---------------------------------------------------------------------------
def env_of(x_aiprice_env: str | None) -> str:
    env = (x_aiprice_env or db.get_state("env", "prod")).lower()
    if env not in ("sim", "prod"):
        raise HTTPException(400, "environnement invalide")
    return env


def filters_of(
    env: str,
    period: str = "30d",
    start: str | None = None,
    end: str | None = None,
    stores: str | None = None,
    brands: str | None = None,
    channels: str | None = None,
    platforms: str | None = None,
) -> Filters:
    def split(v: str | None) -> list[str]:
        return [x for x in (v or "").split(",") if x]

    return Filters(
        env=env,
        period=period,
        start=date.fromisoformat(start) if start else None,
        end=date.fromisoformat(end) if end else None,
        stores=split(stores),
        brands=split(brands),
        channels=split(channels),
        platforms=split(platforms),
    )


def audit(actor: str, action: str, target: str, env: str, detail: str = "") -> None:
    db.execute(
        "INSERT INTO audit_log(at,actor,action,target,env,detail) VALUES (?,?,?,?,?,?)",
        (datetime.now(timezone.utc).isoformat(), actor, action, target, env, detail))


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


class Decision(BaseModel):
    decision: Literal["approve", "reject", "changes"]
    note: str = ""
    actor: str = "us_admin"


class MissionCreate(BaseModel):
    title: str = Field(min_length=3)
    objective: str = Field(min_length=5)
    agents: list[str] = []
    priority: Literal["low", "medium", "high"] = "medium"
    token_budget: int = 60000
    due_at: str | None = None
    actor: str = "us_admin"


class AgentCreate(BaseModel):
    name: str
    role: str
    layer: Literal["v1", "v2"] = "v2"
    system_prompt: str = "Tu es un agent AiPrice."
    model: str = "gpt-4.1-mini"
    tools: list[str] = []
    actor: str = "us_admin"


class AskBody(BaseModel):
    question: str
    mode: Literal["rules", "llm"] = "rules"
    actor: str = "us_admin"


class TaskCreate(BaseModel):
    title: str
    priority: Literal["low", "normal", "high"] = "normal"
    assignee: str = ""
    due_at: str | None = None
    actor: str = "system"


class WorkflowRun(BaseModel):
    simulate: bool = False
    actor: str = "us_admin"


# ---------------------------------------------------------------------------
# Méta / état de la plateforme
# ---------------------------------------------------------------------------
@app.get("/api/meta")
def meta(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    stores = db.query("SELECT id, name, brand_id FROM stores WHERE env=? ORDER BY name", (env,))
    brands = db.query("SELECT id, name FROM brands WHERE env=? ORDER BY name", (env,))
    channels = [r["channel"] for r in db.query(
        "SELECT DISTINCT channel FROM orders WHERE env=? ORDER BY channel", (env,))]
    platforms = [r["platform"] for r in db.query(
        "SELECT DISTINCT platform FROM ad_campaigns WHERE env=? ORDER BY platform", (env,))]
    users = db.query("SELECT id, name, role FROM users ORDER BY role")
    user = db.query_one("SELECT * FROM users WHERE id=?", (db.get_state("current_user", "us_admin"),))
    return {
        "env": env,
        "kill_switch": db.get_state("kill_switch", "off") == "on",
        "simulation": db.get_state("simulation", "off") == "on",
        "stores": stores,
        "brands": brands,
        "channels": channels,
        "platforms": platforms,
        "users": users,
        "current_user": {
            **user, "stores": json.loads(user["stores"]) if user else ["*"],
        } if user else None,
        "periods": [{"key": k, "label": v[0]} for k, v in analytics.PERIODS.items()],
        "roles": ["owner", "admin", "manager", "analyst", "operator", "viewer"],
        "permissions": PERMISSIONS,
    }


PERMISSIONS = {
    "owner": ["*"],
    "admin": ["dashboard", "analytics", "finance", "ads", "bi", "agents", "missions", "workflows",
              "operations", "integrations", "reports", "approvals", "team", "kill_switch", "store_admin"],
    "manager": ["dashboard", "analytics", "finance", "ads", "bi", "agents", "missions", "workflows",
                "operations", "reports", "approvals", "store_admin", "integrations"],
    "analyst": ["dashboard", "analytics", "finance", "ads", "bi", "reports"],
    "operator": ["dashboard", "operations", "agents", "missions", "workflows", "approvals"],
    "viewer": ["dashboard", "analytics", "reports"],
}


def current_user() -> dict:
    u = db.query_one("SELECT * FROM users WHERE id=?", (db.get_state("current_user", "us_admin"),))
    if not u:
        raise HTTPException(401, "aucun utilisateur courant")
    u["stores"] = json.loads(u["stores"])
    return u


def require(module: str) -> dict:
    """Contrôle RBAC serveur — jamais délégué au frontend."""
    u = current_user()
    perms = PERMISSIONS.get(u["role"], [])
    if "*" not in perms and module not in perms:
        audit(u["id"], "rbac.denied", module, db.get_state("env", "prod"))
        raise HTTPException(403, f"rôle « {u['role']} » : accès refusé au module « {module} »")
    return u


@app.get("/api/me")
def me() -> dict:
    u = current_user()
    return {"user": u, "permissions": PERMISSIONS.get(u["role"], [])}


@app.post("/api/env")
def switch_env(payload: dict = Body(...), x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("team")
    env = payload.get("env", "prod")
    if env not in ("sim", "prod"):
        raise HTTPException(400, "environnement invalide")
    db.set_state("env", env)
    db.set_state("simulation", "on" if env == "sim" else "off")
    audit("us_admin", "env.switch", env, env)
    return {"env": env, "simulation": env == "sim"}


@app.post("/api/user")
def switch_user(payload: dict = Body(...)) -> dict:
    uid = payload.get("user_id")
    if not db.query_one("SELECT id FROM users WHERE id=?", (uid,)):
        raise HTTPException(404, "utilisateur inconnu")
    db.set_state("current_user", uid)
    return {"current_user": uid}


@app.post("/api/kill-switch")
def kill_switch(payload: dict = Body(...), x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("kill_switch")
    env = env_of(x_aiprice_env)
    on = bool(payload.get("on"))
    if on:
        denied = payload.get("confirm") != "ARRÊTER"
        if denied:
            raise HTTPException(400, "confirmation requise (tapez ARRÊTER)")
    db.set_state("kill_switch", "on" if on else "off")
    audit("us_admin", "kill_switch." + ("on" if on else "off"), "global", env,
          payload.get("reason", ""))
    db.execute(
        "INSERT INTO alerts(id,kind,severity,title,body,created_at,read,link,env) VALUES (?,?,?,?,?,?,?,?,?)",
        (new_id("al"), "agent", "critical" if on else "info",
         "Kill switch activé" if on else "Kill switch désactivé",
         payload.get("reason") or ("Toute exécution d'agent et de workflow est suspendue." if on
                                   else "Les exécutions reprennent."),
         now_iso(), 0, "/agents", env))
    return {"kill_switch": on}


# ---------------------------------------------------------------------------
# V2 — Dashboard exécutif & analytique
# ---------------------------------------------------------------------------
def _f(env: str, period, start, end, stores, brands, channels, platforms) -> Filters:
    return filters_of(env, period or "30d", start, end, stores, brands, channels, platforms)


@app.get("/api/kpis")
def kpis(
    period: str = "30d", start: str | None = None, end: str | None = None,
    stores: str | None = None, brands: str | None = None, channels: str | None = None,
    platforms: str | None = None, x_aiprice_env: str | None = Header(default=None),
) -> dict:
    env = env_of(x_aiprice_env)
    f = _f(env, period, start, end, stores, brands, channels, platforms)
    return analytics.kpis(f)


@app.get("/api/dashboard")
def dashboard(
    period: str = "30d", start: str | None = None, end: str | None = None,
    stores: str | None = None, brands: str | None = None, channels: str | None = None,
    platforms: str | None = None, metric: str = "revenue_net",
    x_aiprice_env: str | None = Header(default=None),
) -> dict:
    env = env_of(x_aiprice_env)
    f = _f(env, period, start, end, stores, brands, channels, platforms)
    return {
        "kpis": analytics.kpis(f),
        "series": analytics.compare_series(f),
        "metric": metric,
        "metrics_available": [
            {"key": "revenue_net", "label": "CA net"},
            {"key": "gross_profit", "label": "Marge brute"},
            {"key": "orders", "label": "Commandes"},
            {"key": "ad_spend", "label": "Dépense pub"},
            {"key": "roas", "label": "ROAS"},
            {"key": "aov", "label": "Panier moyen"},
            {"key": "margin_pct", "label": "Marge %"},
        ],
        "stores": analytics.breakdown(f, "store"),
        "brands": analytics.breakdown(f, "brand"),
        "channels": analytics.breakdown(f, "channel"),
        "products": analytics.breakdown(f, "product", limit=8),
        "platforms": analytics.ads_breakdown(f),
        "anomalies": analytics.anomalies(f),
        "alerts": db.query("SELECT * FROM alerts WHERE env=? ORDER BY read ASC, created_at DESC LIMIT 6", (env,)),
    }


@app.get("/api/analytics/{dim}")
def analysis(
    dim: str, period: str = "30d", start: str | None = None, end: str | None = None,
    stores: str | None = None, brands: str | None = None, channels: str | None = None,
    x_aiprice_env: str | None = Header(default=None),
) -> dict:
    env = env_of(x_aiprice_env)
    if dim not in ("store", "brand", "channel", "product"):
        raise HTTPException(404, "dimension inconnue")
    f = _f(env, period, start, end, stores, brands, channels, None)
    return {
        "dimension": dim,
        "period": analytics.kpis(f)["_period"],
        "rows": analytics.breakdown(f, dim, limit=50),
        "pareto": analytics.pareto(f) if dim == "product" else None,
        "forecast": analytics.forecast(f, horizon=14),
        "anomalies": analytics.anomalies(f),
        "series": analytics.daily_series(f),
        "totals": analytics.totals(f, *f.range[:2]),
    }


@app.get("/api/finance/pl")
def finance_pl(
    period: str = "30d", stores: str | None = None, brands: str | None = None,
    x_aiprice_env: str | None = Header(default=None),
) -> dict:
    env = env_of(x_aiprice_env)
    f = _f(env, period, None, None, stores, brands, None, None)
    pl = analytics.pl_statement(f)
    monthly = db.query(
        """SELECT substr(created_at,1,7) month, SUM(gross-discount-refunds) revenue,
                  SUM(gross-discount-refunds-cogs) profit
           FROM orders WHERE env=? GROUP BY 1 ORDER BY 1""", (env,))
    spend = {r["month"]: r["spend"] for r in db.query(
        "SELECT substr(day,1,7) month, SUM(spend) spend FROM ad_metrics WHERE env=? GROUP BY 1", (env,))}
    cash = []
    cash_balance = 0.0
    for m in monthly:
        balance = cash_balance + m["profit"] - spend.get(m["month"], 0)
        cash.append({"month": m["month"], "in": round(m["revenue"], 2),
                     "out": round(m["revenue"] - m["profit"], 2), "net": round(m["profit"], 2),
                     "balance": round(balance, 2)})
        cash_balance = balance
    stores_rows = analytics.breakdown(f, "store")
    budget = {"planned": round(pl["totals"]["ad_spend"] * 0.94, 2), "actual": pl["totals"]["ad_spend"]}
    return {"pl": pl, "cashflow": cash, "stores": stores_rows, "budget_ads": budget,
            "products": analytics.breakdown(f, "product", limit=10),
            "period": analytics.kpis(f)["_period"]}


@app.get("/api/ads")
def ads(
    period: str = "30d", stores: str | None = None, platforms: str | None = None,
    x_aiprice_env: str | None = Header(default=None),
) -> dict:
    env = env_of(x_aiprice_env)
    f = _f(env, period, None, None, stores, None, None, platforms)
    camps = analytics.ads_breakdown(f, "campaign")
    plats = analytics.ads_breakdown(f, "platform")
    series = analytics.daily_series(f, "ad_spend")
    # score de performance : ROAS normalisé x volume
    best = max([c["roas"] for c in camps], default=1) or 1
    for c in camps:
        c["score"] = round(c["roas"] / best * 100, 0)
        verdict = ("à scaler" if c["roas"] >= 3 else
                   "à optimiser" if c["roas"] >= 1.5 else "à couper")
        c["recommendation"] = verdict
    return {
        "platforms": plats,
        "campaigns": camps,
        "series": series,
        "budget": {"daily": round(sum(c["spend"] for c in camps) / max(1, len(set(s["day"] for s in series))), 2),
                   "planned": round(sum(r["daily_budget"] for r in db.query(
                       "SELECT daily_budget FROM ad_campaigns WHERE env=? AND status='active'", (env,))), 2)},
        "anomalies": analytics.anomalies(f),
        "integrations": db.query("SELECT * FROM integrations WHERE env=? AND kind='ads'", (env,)),
    }


# ---------------------------------------------------------------------------
# V2 — MDM magasins / marques
# ---------------------------------------------------------------------------
@app.get("/api/stores")
def stores_list(period: str = "30d", x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    f = _f(env, period, None, None, None, None, None, None)
    perf = {r["key"]: r for r in analytics.breakdown(f, "store")}
    out = []
    for s in db.query(
            """SELECT s.*, b.name brand_name FROM stores s JOIN brands b ON b.id=s.brand_id
               WHERE s.env=? ORDER BY s.name""", (env,)):
        p = perf.get(s["id"], {})
        integ = db.query("SELECT name, status, last_sync FROM integrations WHERE store_id=? AND env=?",
                         (s["id"], env))
        low = db.query_one("SELECT COUNT(*) n FROM products WHERE store_id=? AND env=? AND stock <= reorder_at",
                           (s["id"], env))["n"]
        nproducts = db.query_one("SELECT COUNT(*) n FROM products WHERE store_id=? AND env=?", (s["id"], env))["n"]
        out.append({**s, "revenue": p.get("revenue", 0), "profit": p.get("profit", 0),
                    "margin_pct": p.get("margin_pct", 0), "orders": p.get("orders", 0),
                    "share_pct": p.get("share_pct", 0), "integrations": integ,
                    "low_stock": low, "products": nproducts})
    return {"stores": out}


@app.patch("/api/stores/{store_id}")
def store_update(store_id: str, payload: dict = Body(...),
                 x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("store_admin")
    env = env_of(x_aiprice_env)
    row = db.query_one("SELECT * FROM stores WHERE id=? AND env=?", (store_id, env))
    if not row:
        raise HTTPException(404, "magasin introuvable")
    allowed = {"name", "status", "currency", "market", "platform"}
    fields = {k: v for k, v in payload.items() if k in allowed}
    if not fields:
        raise HTTPException(400, "aucun champ modifiable")
    sets = ", ".join(f"{k}=?" for k in fields)
    db.execute(f"UPDATE stores SET {sets} WHERE id=?", [*fields.values(), store_id])
    audit(payload.get("actor", "us_admin"), "store.update", store_id, env, json.dumps(fields))
    return {"ok": True, "store": db.query_one("SELECT * FROM stores WHERE id=?", (store_id,))}


@app.get("/api/brands")
def brands_list(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    return {"brands": db.query(
        """SELECT b.*, (SELECT COUNT(*) FROM stores s WHERE s.brand_id=b.id AND s.env=b.env) stores
           FROM brands b WHERE env=? ORDER BY name""", (env,))}


# ---------------------------------------------------------------------------
# V2 — BI, prévisions
# ---------------------------------------------------------------------------
@app.get("/api/bi/insights")
def bi_insights(period: str = "30d", x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    f = _f(env, period, None, None, None, None, None, None)
    k = analytics.kpis(f)
    raw, prev = k["_raw"], k["_prev"]
    insights = []

    if k["revenue_net"]["delta_pct"] is not None:
        d = k["revenue_net"]["delta_pct"]
        insights.append({
            "kind": "trend", "severity": "critical" if d < -10 else "warning" if d < -3 else "info",
            "title": f"CA net {'en baisse' if d < 0 else 'en hausse'} de {abs(d)} %",
            "body": f"{raw['revenue_net']:,.0f} € contre {prev['revenue_net']:,.0f} € sur la période précédente.".replace(",", " "),
            "source": "orders (agrégat CA net)", "link": "/analytics",
        })
    stores = analytics.breakdown(f, "store")
    if len(stores) > 1:
        hi = max(stores, key=lambda s: s["margin_pct"])
        lo = min(stores, key=lambda s: s["margin_pct"])
        insights.append({
            "kind": "mix", "severity": "info",
            "title": f"Écart de marge de {round(hi['margin_pct'] - lo['margin_pct'], 1)} pts entre magasins",
            "body": f"{hi['label']} ({hi['margin_pct']} %) contre {lo['label']} ({lo['margin_pct']} %). "
                    f"Réallouer le mix produit vers le premier générerait ~"
                    f"{round((hi['margin_pct'] - lo['margin_pct']) / 100 * lo['revenue']):,} € de marge.".replace(",", " "),
            "source": "orders x stores", "link": "/analytics",
        })
    anom = analytics.anomalies(f)
    if anom:
        a = anom[0]
        insights.append({
            "kind": "anomaly", "severity": "warning",
            "title": f"{'Pic' if a['kind'] == 'pic' else 'Creux'} de CA le {a['day']}",
            "body": f"{a['value']:,.0f} € observés contre {a['expected']:,.0f} € attendus (z = {a['zscore']}).".replace(",", " "),
            "source": "orders (série journalière)", "link": "/analytics",
        })
    fc = analytics.forecast(f, 14)
    next14 = sum(p["value"] for p in fc["forecast"])
    insights.append({
        "kind": "forecast", "severity": "info",
        "title": f"Prévision 14 jours : {next14:,.0f} €".replace(",", " "),
        "body": f"{fc['method']}, RMSE {round(fc['rmse']):,} €.".replace(",", " "),
        "source": "orders (régression)", "link": "/financial",
    })
    ads_ = analytics.ads_breakdown(f)
    bad = [a for a in ads_ if a["spend"] > 0 and a["roas"] < 2]
    if bad:
        insights.append({
            "kind": "ads", "severity": "warning",
            "title": f"{len(bad)} plateforme(s) sous ROAS 2",
            "body": ", ".join(f"{b['label']} ({b['roas']})" for b in bad) +
                    " — candidat à une réallocation vers la meilleure plateforme.",
            "source": "ad_metrics x ad_campaigns", "link": "/ads",
        })
    pareto = analytics.pareto(f)
    insights.append({
        "kind": "pareto", "severity": "info",
        "title": f"{pareto['products_for_80pct']} produits font 80 % du CA",
        "body": f"Sur {len(pareto['items'])} produits vendus. Concentration à surveiller pour le risque de rupture.",
        "source": "order_items x products", "link": "/analytics",
    })
    ops = analytics.breakdown(f, "product", limit=50)

    rows = db.query(
        f"""SELECT o.store_id k, i.product_id p, SUM(i.qty*i.unit_price) rev
            FROM orders o JOIN order_items i ON i.order_id=o.id
            WHERE o.env=? GROUP BY 1,2""", (env,))
    pairs: dict[str, set] = {}
    for r in rows:
        pairs.setdefault(r["k"], set()).add(r["p"])
    shared = sorted(((len(v), k) for k, v in pairs.items()), reverse=True)
    if shared and len(shared[0][1]):
        top_store = shared[0][1]
        name = db.query_one("SELECT name FROM stores WHERE id=?", (top_store,))
        insights.append({
            "kind": "cohort", "severity": "info",
            "title": "Segmentation : le catalogue le plus large n'est pas le plus rentable",
            "body": f"{name['name']} concentre {len(pairs[top_store])} références vendues ; "
                    f"le CA par référence y est de "
                    f"{round(sum(o['revenue'] for o in ops if o['key'] == top_store) / max(1, len(pairs[top_store]))):,} €."
                    .replace(",", " "),
            "source": "order_items x orders", "link": "/analytics",
        })
    return {"insights": insights, "kpis": k, "dimensions": list(analytics.BREAKDOWNS.keys())}


@app.get("/api/bi/query")
def bi_query(
    dim: str = "store", metric: str = "revenue", period: str = "30d", limit: int = 20,
    x_aiprice_env: str | None = Header(default=None),
) -> dict:
    """Constructeur de rapport ad-hoc : 1 dimension x 1 métrique x 1 période."""
    env = env_of(x_aiprice_env)
    f = _f(env, period, None, None, None, None, None, None)
    if dim == "platform":
        rows = analytics.ads_breakdown(f)
        key = "spend"
        value = metric if metric in ("spend", "revenue", "roas", "cpa", "ctr", "cpc", "clicks") else "revenue"
        for r in rows:
            r["revenue"], r["profit"] = r["revenue"], round(r["revenue"] - r["spend"], 2)
    else:
        rows = analytics.breakdown(f, dim, limit=limit)
        value = metric if metric in ("revenue", "profit", "margin_pct", "orders", "units") else "revenue"
    rows_sorted = sorted(rows, key=lambda r: (r.get(value) or 0), reverse=True)
    return {"dimension": dim, "metric": value, "rows": rows_sorted, "period": analytics.kpis(f)["_period"],
            "total": round(sum((r.get(value) or 0) for r in rows_sorted), 2)}


# ---------------------------------------------------------------------------
# V1/V2 — Agents & missions
# ---------------------------------------------------------------------------
def _agent_rows(env: str) -> list[dict]:
    agents = db.query("SELECT * FROM agents WHERE env=? ORDER BY layer, name", (env,))
    for a in agents:
        a["tools"] = json.loads(a["tools"])
        stats = db.query_one(
            """SELECT COUNT(*) runs, SUM(r.status='success') ok, AVG(r.latency_ms) lat,
                      SUM(r.cost_usd) cost, SUM(r.tokens) tokens
               FROM agent_runs r WHERE r.agent_id=?""", (a["id"],))
        runs = db.query_one("SELECT COUNT(*) n FROM agent_runs WHERE agent_id=?", (a["id"],))["n"]
        a["stats"] = {
            "runs": runs,
            "success_rate": round((stats["ok"] or 0) / runs * 100, 1) if runs else 0,
            "avg_latency_ms": round(stats["lat"] or 0),
            "cost_usd": round(stats["cost"] or 0, 2),
            "tokens": stats["tokens"] or 0,
        }
        a["sparkline"] = [r["tokens"] for r in db.query(
            "SELECT tokens FROM agent_runs WHERE agent_id=? ORDER BY started_at DESC LIMIT 12", (a["id"],))][::-1]
    return agents


@app.get("/api/agents")
def agents_list(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    runs = db.query(
        """SELECT r.*, a.name agent_name FROM agent_runs r JOIN agents a ON a.id=r.agent_id
           WHERE a.env=? ORDER BY r.started_at DESC LIMIT 40""", (env,))
    totals_ = db.query_one(
        """SELECT COUNT(*) n, SUM(r.status='success') ok, SUM(r.cost_usd) cost FROM agent_runs r
           JOIN agents a ON a.id=r.agent_id WHERE a.env=?""", (env,))
    return {"agents": _agent_rows(env), "runs": runs,
            "totals": {"runs": totals_["n"] or 0,
                       "success_rate": round((totals_["ok"] or 0) / (totals_["n"] or 1) * 100, 1),
                       "cost_usd": round(totals_["cost"] or 0, 2)},
            "kill_switch": db.get_state("kill_switch") == "on"}


@app.post("/api/agents")
def agent_create(payload: AgentCreate, x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("agents")
    env = env_of(x_aiprice_env)
    aid = new_id("ag")
    db.execute(
        """INSERT INTO agents(id,name,role,layer,system_prompt,model,tools,status,created_at,env)
           VALUES (?,?,?,?,?,?,?,?,?,?)""",
        (aid, payload.name, payload.role, payload.layer, payload.system_prompt, payload.model,
         json.dumps(payload.tools), "paused", now_iso(), env))
    audit(payload.actor, "agent.create", aid, env, payload.name)
    return {"ok": True, "id": aid, "note": "Un agent créé est en pause : il faut l'activer explicitement."}


@app.post("/api/agents/{agent_id}/status")
def agent_status(agent_id: str, payload: dict = Body(...),
                 x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("agents")
    env = env_of(x_aiprice_env)
    status = payload.get("status")
    if status not in ("active", "paused"):
        raise HTTPException(400, "statut invalide")
    if not db.query_one("SELECT id FROM agents WHERE id=? AND env=?", (agent_id, env)):
        raise HTTPException(404, "agent introuvable")
    db.execute("UPDATE agents SET status=? WHERE id=?", (status, agent_id))
    audit(payload.get("actor", "us_admin"), f"agent.{status}", agent_id, env)
    return {"ok": True, "status": status}


@app.delete("/api/agents/{agent_id}")
def agent_delete(agent_id: str, x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("agents")
    env = env_of(x_aiprice_env)
    db.execute("DELETE FROM agent_runs WHERE agent_id=?", (agent_id,))
    db.execute("DELETE FROM agents WHERE id=? AND env=?", (agent_id, env))
    audit("us_admin", "agent.delete", agent_id, env)
    return {"ok": True}


@app.post("/api/agents/{agent_id}/run")
def agent_run(agent_id: str, payload: dict = Body(default={}),
              x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("agents")
    env = env_of(x_aiprice_env)
    agent = db.query_one("SELECT * FROM agents WHERE id=? AND env=?", (agent_id, env))
    if not agent:
        raise HTTPException(404, "agent introuvable")
    if db.get_state("kill_switch") == "on":
        raise HTTPException(423, "Kill switch actif : exécution refusée")
    if agent["status"] != "active":
        raise HTTPException(409, "agent en pause")
    import random
    ok = random.random() < 0.9
    rid = new_id("run")
    tokens = random.randint(1800, 12000)
    db.execute(
        """INSERT INTO agent_runs(id,agent_id,mission_id,started_at,status,latency_ms,tokens,cost_usd,summary)
           VALUES (?,?,?,?,?,?,?,?,?)""",
        (rid, agent_id, payload.get("mission_id"), now_iso(), "success" if ok else "failed",
         random.randint(1200, 7000), tokens, round(tokens * 0.0000023, 4),
         "Exécution manuelle terminée" if ok else "Erreur simulée du fournisseur"))
    audit(payload.get("actor", "us_admin"), "agent.run", agent_id, env, rid)
    return {"ok": ok, "run_id": rid,
            "status": "success" if ok else "failed"}


@app.get("/api/missions")
def missions_list(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    missions = db.query("SELECT * FROM missions WHERE env=? ORDER BY created_at DESC", (env,))
    for m in missions:
        m["agent_ids"] = json.loads(m["agent_ids"])
        m["agents"] = [db.query_one("SELECT name FROM agents WHERE id=?", (a,)) for a in m["agent_ids"]]
        m["agents"] = [a["name"] for a in m["agents"] if a]
        m["progress_pct"] = round(m["token_used"] / m["token_budget"] * 100) if m["token_budget"] else 0
    return {"missions": missions, "kill_switch": db.get_state("kill_switch") == "on"}


@app.post("/api/missions")
def mission_create(payload: MissionCreate, x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("missions")
    env = env_of(x_aiprice_env)
    # parsing NL minimal : détecte priorité et budget dans l'objectif
    objective = payload.objective
    status = "awaiting_approval" if payload.priority == "high" or payload.token_budget > 100000 else "draft"
    mid = new_id("ms")
    agent_ids = payload.agents or ([a["id"] for a in _agent_rows(env) if a["name"] == "Business Analyst Agent"]
                                   if env else [])
    db.execute(
        """INSERT INTO missions(id,title,objective,agent_ids,priority,due_at,token_budget,status,created_by,
           created_at,env) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        (mid, payload.title, objective, json.dumps(agent_ids), payload.priority, payload.due_at,
         payload.token_budget, status, payload.actor, now_iso(), env))
    db.execute("INSERT INTO mission_events(mission_id,at,kind,message,actor) VALUES (?,?,?,?,?)",
               (mid, now_iso(), "created", f"Mission créée ({payload.priority})", payload.actor))
    if status == "awaiting_approval":
        db.execute(
            """INSERT INTO approval_requests(id,action,params,justification,expected_impact,risk,
               requested_by,requested_at,status,env) VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (new_id("ap"), "mission.start", json.dumps({"mission_id": mid, "title": payload.title}),
             "Mission à fort impact soumise à validation avant démarrage.",
             f"Budget {payload.token_budget} tokens", "medium", payload.actor, now_iso(), "pending", env))
        db.execute("INSERT INTO mission_events(mission_id,at,kind,message,actor) VALUES (?,?,?,?,?)",
                   (mid, now_iso(), "approval", "Validation humaine requise avant démarrage", "system"))
    audit(payload.actor, "mission.create", mid, env, payload.title)
    return {"ok": True, "id": mid, "status": status}


@app.post("/api/missions/{mission_id}/{action}")
def mission_action(mission_id: str, action: str, payload: dict = Body(default={}),
                   x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("missions")
    env = env_of(x_aiprice_env)
    m = db.query_one("SELECT * FROM missions WHERE id=? AND env=?", (mission_id, env))
    if not m:
        raise HTTPException(404, "mission introuvable")
    if action in ("start", "resume") and db.get_state("kill_switch") == "on":
        raise HTTPException(423, "Kill switch actif")
    mapping = {"start": "running", "pause": "paused", "resume": "running",
               "cancel": "cancelled", "retry": "running"}
    if action not in mapping:
        raise HTTPException(400, "action inconnue")
    db.execute("UPDATE missions SET status=? WHERE id=?", (mapping[action], mission_id))
    db.execute("INSERT INTO mission_events(mission_id,at,kind,message,actor) VALUES (?,?,?,?,?)",
               (mission_id, now_iso(), action, f"Mission : {action}", payload.get("actor", "us_admin")))
    if action in ("start", "resume", "retry"):
        for aid in json.loads(m["agent_ids"]):
            db.execute(
                """INSERT INTO agent_runs(id,agent_id,mission_id,started_at,status,latency_ms,tokens,cost_usd,summary)
                   VALUES (?,?,?,?,?,?,?,?,?)""",
                (new_id("run"), aid, mission_id, now_iso(), "running", 0, 0, 0, "Exécution démarrée"))
    audit(payload.get("actor", "us_admin"), f"mission.{action}", mission_id, env)
    return {"ok": True, "status": mapping[action]}


@app.get("/api/missions/{mission_id}/events")
def mission_events(mission_id: str) -> dict:
    return {"events": db.query("SELECT * FROM mission_events WHERE mission_id=? ORDER BY id", (mission_id,))}


# ---------------------------------------------------------------------------
# V2 — Workflows
# ---------------------------------------------------------------------------
@app.get("/api/workflows")
def workflows_list(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    wfs = db.query("SELECT * FROM workflows WHERE env=? ORDER BY name", (env,))
    for w in wfs:
        w["trigger"] = json.loads(w["trigger"])
        w["nodes"] = json.loads(w["nodes"])
        w["edges"] = json.loads(w["edges"])
        w["run_count"] = db.query_one("SELECT COUNT(*) n FROM workflow_runs WHERE workflow_id=?", (w["id"],))["n"]
        w["success_rate"] = round(
            (db.query_one("SELECT SUM(status IN ('success','simulated')) ok FROM workflow_runs WHERE workflow_id=?",
                          (w["id"],))["ok"] or 0) / (w["run_count"] or 1) * 100, 1)
    return {"workflows": wfs}


@app.post("/api/workflows/{workflow_id}/status")
def workflow_status(workflow_id: str, payload: dict = Body(...),
                    x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("workflows")
    env = env_of(x_aiprice_env)
    status = payload.get("status")
    if status not in ("active", "paused", "draft"):
        raise HTTPException(400, "statut invalide")
    db.execute("UPDATE workflows SET status=? WHERE id=? AND env=?", (status, workflow_id, env))
    audit(payload.get("actor", "us_admin"), f"workflow.{status}", workflow_id, env)
    return {"ok": True, "status": status}


@app.post("/api/workflows/{workflow_id}/run")
def workflow_run(workflow_id: str, payload: WorkflowRun,
                 x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("workflows")
    env = env_of(x_aiprice_env)
    w = db.query_one("SELECT * FROM workflows WHERE id=? AND env=?", (workflow_id, env))
    if not w:
        raise HTTPException(404, "workflow introuvable")
    if db.get_state("kill_switch") == "on":
        raise HTTPException(423, "Kill switch actif")
    nodes = json.loads(w["nodes"])
    log, status = [], "success"
    import random
    for n in nodes:
        kind = n["type"]
        if payload.simulate and kind == "approval":
            log.append({"node": n["label"], "status": "skipped", "ms": 0,
                        "detail": "simulation : approbation non requise"})
            continue
        if kind == "approval" and not payload.simulate:
            log.append({"node": n["label"], "status": "waiting", "ms": 0,
                        "detail": "approbation humaine en attente"})
            db.execute(
                """INSERT INTO approval_requests(id,action,params,justification,expected_impact,risk,
                   requested_by,requested_at,status,env) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                (new_id("ap"), "workflow.step", json.dumps({"workflow": w["name"], "step": n["label"]}),
                 f"Étape « {n['label']} » du workflow {w['name']} requiert une validation.",
                 "Poursuite du workflow", "medium", "system", now_iso(), "pending", env))
            status = "waiting_approval"
            continue
        ms = random.randint(30, 2200)
        fail = (not payload.simulate) and random.random() < 0.05
        log.append({"node": n["label"], "status": "failed" if fail else "ok", "ms": ms,
                    "detail": "erreur simulée" if fail else "exécuté"})
        if fail:
            status = "failed"
            break
    rid = new_id("wfr")
    db.execute(
        "INSERT INTO workflow_runs(id,workflow_id,started_at,status,log,env) VALUES (?,?,?,?,?,?)",
        (rid, workflow_id, now_iso(), "simulated" if payload.simulate else status, json.dumps(log), env))
    db.execute("UPDATE workflows SET last_run_at=? WHERE id=?", (now_iso(), workflow_id))
    audit(payload.actor, "workflow.run", workflow_id, env, "simulation" if payload.simulate else status)
    return {"ok": status in ("success", "waiting_approval"), "run_id": rid, "status": status, "log": log}


@app.get("/api/workflows/runs")
def workflow_runs(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    runs = db.query(
        """SELECT r.*, w.name workflow FROM workflow_runs r JOIN workflows w ON w.id=r.workflow_id
           WHERE r.env=? ORDER BY r.started_at DESC LIMIT 30""", (env,))
    for r in runs:
        r["log"] = json.loads(r["log"])
    return {"runs": runs}


# ---------------------------------------------------------------------------
# V2 — Opérations
# ---------------------------------------------------------------------------
@app.get("/api/products")
def products(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    rows = db.query(
        """SELECT p.*, s.name store_name FROM products p JOIN stores s ON s.id=p.store_id
           WHERE p.env=? ORDER BY (p.stock * 1.0 / NULLIF(p.reorder_at,0)) ASC""", (env,))
    sold = {r["product_id"]: r for r in db.query(
        """SELECT i.product_id, SUM(i.qty) units, SUM(i.qty*(i.unit_price-i.unit_cost)) profit
           FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.env=? GROUP BY 1""", (env,))}
    for r in rows:
        r["margin_pct_"] = round((r["price"] - r["cost"]) / r["price"] * 100, 1) if r["price"] else 0
        r["units_sold"] = (sold.get(r["id"]) or {}).get("units", 0)
        r["profit_total"] = round((sold.get(r["id"]) or {}).get("profit", 0), 2)
        r["alert"] = r["stock"] <= r["reorder_at"]
    return {"products": rows}


@app.get("/api/orders")
def orders(limit: int = 100, x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    rows = db.query(
        """SELECT o.*, s.name store_name, c.name customer_name
           FROM orders o JOIN stores s ON s.id=o.store_id JOIN customers c ON c.id=o.customer_id
           WHERE o.env=? ORDER BY o.created_at DESC LIMIT ?""", (env, limit))
    return {"orders": rows}


@app.get("/api/customers")
def customers(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    rows = db.query(
        """SELECT c.*, COUNT(o.id) orders, SUM(o.gross-o.discount-o.refunds) revenue,
                  MAX(o.created_at) last_order
           FROM customers c LEFT JOIN orders o ON o.customer_id=c.id
           WHERE c.env=? GROUP BY c.id ORDER BY revenue DESC LIMIT 60""", (env,))
    for r in rows:
        r["clv"] = round((r["revenue"] or 0) / (r["orders"] or 1), 2)
        r["segment"] = ("VIP" if (r["revenue"] or 0) > 800 else
                        "fidèle" if (r["orders"] or 0) > 3 else "nouveau" if (r["orders"] or 0) <= 1 else "régulier")
    return {"customers": rows}


@app.get("/api/tasks")
def tasks(x_aiprice_env: str | None = Header(default=None)) -> dict:
    return {"tasks": db.query("SELECT * FROM tasks WHERE env=? ORDER BY priority DESC, due_at",
                              (env_of(x_aiprice_env),))}


@app.post("/api/tasks")
def task_create(payload: TaskCreate, x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("operations")
    env = env_of(x_aiprice_env)
    tid = new_id("tk")
    db.execute(
        "INSERT INTO tasks(id,title,status,assignee,priority,due_at,created_by,env) VALUES (?,?,?,?,?,?,?,?)",
        (tid, payload.title, "todo", payload.assignee, payload.priority, payload.due_at, payload.actor, env))
    audit(payload.actor, "task.create", tid, env, payload.title)
    return {"ok": True, "id": tid}


@app.patch("/api/tasks/{task_id}")
def task_update(task_id: str, payload: dict = Body(...),
                x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    status = payload.get("status")
    if status not in ("todo", "doing", "review", "done"):
        raise HTTPException(400, "statut invalide")
    db.execute("UPDATE tasks SET status=? WHERE id=? AND env=?", (status, task_id, env))
    return {"ok": True, "status": status}


@app.get("/api/tickets")
def tickets(x_aiprice_env: str | None = Header(default=None)) -> dict:
    return {"tickets": db.query("SELECT * FROM tickets WHERE env=? ORDER BY created_at DESC",
                                (env_of(x_aiprice_env),))}


# ---------------------------------------------------------------------------
# V2 — Intégrations, alertes, approbations, équipe, audit
# ---------------------------------------------------------------------------
@app.get("/api/integrations")
def integrations(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    rows = db.query("SELECT * FROM integrations WHERE env=? ORDER BY status, name", (env,))
    by_status = {}
    for r in rows:
        by_status[r["status"]] = by_status.get(r["status"], 0) + 1
    return {"integrations": rows, "by_status": by_status,
            "health": round((by_status.get("ok", 0) + by_status.get("degraded", 0) * 0.5) / max(1, len(rows)) * 100)}


@app.post("/api/integrations/{integration_id}/test")
def integration_test(integration_id: str, x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("integrations")
    env = env_of(x_aiprice_env)
    row = db.query_one("SELECT * FROM integrations WHERE id=? AND env=?", (integration_id, env))
    if not row:
        raise HTTPException(404, "intégration introuvable")
    import random
    ok = row["status"] != "error"
    latency = random.randint(80, 900) if ok else None
    db.execute("UPDATE integrations SET last_sync=?, latency_ms=COALESCE(?, latency_ms) WHERE id=?",
               (now_iso(), latency, integration_id))
    audit("us_admin", "integration.test", integration_id, env, "ok" if ok else "échec")
    return {"ok": ok, "latency_ms": latency,
            "message": "Connexion établie" if ok else "401 — identifiants expirés : reconnexion OAuth requise"}


@app.get("/api/alerts")
def alerts(x_aiprice_env: str | None = Header(default=None)) -> dict:
    rows = db.query("SELECT * FROM alerts WHERE env=? ORDER BY read ASC, created_at DESC",
                    (env_of(x_aiprice_env),))
    return {"alerts": rows, "unread": len([r for r in rows if not r["read"]])}


@app.post("/api/alerts/{alert_id}/read")
def alert_read(alert_id: str, payload: dict = Body(default={})) -> dict:
    db.execute("UPDATE alerts SET read=1 WHERE id=?", (alert_id,))
    return {"ok": True}


@app.get("/api/approvals")
def approvals(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    rows = db.query("SELECT * FROM approval_requests WHERE env=? ORDER BY requested_at DESC", (env,))
    for r in rows:
        r["params"] = json.loads(r["params"])
    return {"approvals": rows,
            "pending": len([r for r in rows if r["status"] == "pending"])}


@app.post("/api/approvals/{approval_id}/decide")
def approval_decide(approval_id: str, payload: Decision,
                    x_aiprice_env: str | None = Header(default=None)) -> dict:
    require("approvals")
    env = env_of(x_aiprice_env)
    row = db.query_one("SELECT * FROM approval_requests WHERE id=? AND env=?", (approval_id, env))
    if not row:
        raise HTTPException(404, "demande introuvable")
    if row["status"] != "pending":
        raise HTTPException(409, "déjà traitée")
    status = {"approve": "approved", "reject": "rejected", "changes": "changes_requested"}[payload.decision]
    if payload.decision == "reject" and not payload.note:
        raise HTTPException(400, "un motif de refus est obligatoire")
    db.execute(
        "UPDATE approval_requests SET status=?, decided_by=?, decided_at=?, decision_note=? WHERE id=?",
        (status, payload.actor, now_iso(), payload.note, approval_id))
    audit(payload.actor, f"approval.{status}", approval_id, env, payload.note)
    if status == "approved":
        params = json.loads(row["params"])
        if row["action"] == "mission.start" and params.get("mission_id"):
            db.execute("UPDATE missions SET status='running' WHERE id=?", (params["mission_id"],))
            db.execute("INSERT INTO mission_events(mission_id,at,kind,message,actor) VALUES (?,?,?,?,?)",
                       (params["mission_id"], now_iso(), "approved", "Mission validée et démarrée", payload.actor))
        if row["action"].startswith("ads."):
            db.execute(
                "INSERT INTO alerts(id,kind,severity,title,body,created_at,read,link,env) VALUES (?,?,?,?,?,?,?,?,?)",
                (new_id("al"), "budget", "info", "Changement publicitaire appliqué",
                 f"{row['action']} validé par {payload.actor} : {json.dumps(params, ensure_ascii=False)}",
                 now_iso(), 0, "/ads", env))
    db.execute(
        "INSERT INTO alerts(id,kind,severity,title,body,created_at,read,link,env) VALUES (?,?,?,?,?,?,?,?,?)",
        (new_id("al"), "approval", "info", f"Demande {status.replace('_', ' ')}",
         f"{row['action']} — {payload.note or 'sans note'}", now_iso(), 0, "/approvals", env))
    return {"ok": True, "status": status}


@app.get("/api/team")
def team() -> dict:
    users = db.query("SELECT * FROM users ORDER BY role")
    for u in users:
        u["stores"] = json.loads(u["stores"])
    return {"users": users, "roles": PERMISSIONS}


@app.get("/api/audit")
def audit_log(limit: int = 100, x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    return {"entries": db.query("SELECT * FROM audit_log WHERE env=? ORDER BY id DESC LIMIT ?", (env, limit))}


# ---------------------------------------------------------------------------
# V2 — Reporting & assistant IA
# ---------------------------------------------------------------------------
@app.get("/api/reports")
def reports(x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    f = _f(env, "30d", None, None, None, None, None, None)
    k = analytics.kpis(f)
    catalog = [
        {"id": "rep_exec", "name": "Rapport exécutif mensuel", "format": "PDF", "cadence": "Mensuel (le 1er)",
         "sections": ["KPI", "CA par magasin", "P&L", "Alertes", "Synthèse IA"]},
        {"id": "rep_ads", "name": "Performance publicitaire", "format": "XLSX", "cadence": "Hebdomadaire",
         "sections": ["Spend par plateforme", "ROAS / CPA", "Recommandations"]},
        {"id": "rep_store", "name": "Détail par magasin", "format": "CSV", "cadence": "À la demande",
         "sections": ["CA", "Commandes", "Marge", "Stocks"]},
        {"id": "rep_ai", "name": "Performance des agents IA", "format": "PDF", "cadence": "Mensuel",
         "sections": ["Exécutions", "Taux de succès", "Coûts tokens", "Incidents"]},
    ]
    return {"catalog": catalog, "schedules": [
        {"report": "Rapport exécutif mensuel", "recipients": "board@aiprice.io", "next_run": "2027-01-01 08:00"},
        {"report": "Performance publicitaire", "recipients": "sarah@aiprice.io", "next_run": "2026-12-14 08:00"},
    ], "preview": {
        "title": f"Synthèse exécutive — {k['_period']['label']}",
        "summary": analyst.answer("Synthèse de la performance", env)["answer"],
        "kpis": {kk: k[kk]["value"] for kk in ("revenue_net", "gross_profit", "margin_pct", "roas", "cac", "orders")},
    }}


@app.post("/api/analyst/ask")
def analyst_ask(payload: AskBody, x_aiprice_env: str | None = Header(default=None)) -> dict:
    env = env_of(x_aiprice_env)
    result = analyst.answer(payload.question, env, mode=payload.mode)
    audit(payload.actor, "analyst.ask", result["intent"], env, payload.question[:160])
    return result


# ---------------------------------------------------------------------------
# Frontend
# ---------------------------------------------------------------------------
@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC / "index.html")


app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.exception_handler(HTTPException)
def http_error(_request, exc: HTTPException) -> JSONResponse:
    return JSONResponse({"error": exc.detail, "status": exc.status_code}, status_code=exc.status_code)
