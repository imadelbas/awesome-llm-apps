"""Base de données AiPrice — source unique de vérité.

Un seul schéma relationnel (SQLite pour le prototype, PostgreSQL en cible).
Les données simulées et réelles ne cohabitent jamais : chaque ligne métier
porte un `env` ('sim' | 'prod') et **toutes** les requêtes analytiques sont
filtrées par l'environnement actif. C'est l'invariant le plus important du
prototype (voir ARCHITECTURE.md, section « Séparation sim / prod »).
"""
from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any, Iterable

DB_PATH = Path(__file__).resolve().parent / "aiprice.db"

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS brands (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT,
    env         TEXT NOT NULL CHECK (env IN ('sim','prod'))
);

CREATE TABLE IF NOT EXISTS stores (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    brand_id    TEXT NOT NULL REFERENCES brands(id),
    platform    TEXT NOT NULL,
    currency    TEXT NOT NULL,
    market      TEXT,
    status      TEXT NOT NULL DEFAULT 'active',
    env         TEXT NOT NULL CHECK (env IN ('sim','prod'))
);

CREATE TABLE IF NOT EXISTS products (
    id          TEXT PRIMARY KEY,
    sku         TEXT NOT NULL,
    name        TEXT NOT NULL,
    brand_id    TEXT NOT NULL REFERENCES brands(id),
    store_id    TEXT NOT NULL REFERENCES stores(id),
    cost        REAL NOT NULL,
    price       REAL NOT NULL,
    stock       INTEGER NOT NULL,
    reorder_at  INTEGER NOT NULL,
    supplier    TEXT,
    env         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    email       TEXT NOT NULL,
    country     TEXT,
    created_at  TEXT NOT NULL,
    env         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
    id          TEXT PRIMARY KEY,
    store_id    TEXT NOT NULL REFERENCES stores(id),
    customer_id TEXT NOT NULL REFERENCES customers(id),
    created_at  TEXT NOT NULL,          -- ISO, toujours stocké en UTC
    status      TEXT NOT NULL,
    channel     TEXT NOT NULL,
    currency    TEXT NOT NULL,
    fx_to_usd   REAL NOT NULL DEFAULT 1.0,
    gross       REAL NOT NULL,          -- CA brut (devise boutique)
    discount    REAL NOT NULL,
    refunds     REAL NOT NULL,
    shipping    REAL NOT NULL,
    tax         REAL NOT NULL,
    cogs        REAL NOT NULL,
    env         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id    TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id  TEXT NOT NULL REFERENCES products(id),
    qty         INTEGER NOT NULL,
    unit_price  REAL NOT NULL,
    unit_cost   REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS ad_campaigns (
    id          TEXT PRIMARY KEY,
    store_id    TEXT NOT NULL REFERENCES stores(id),
    platform    TEXT NOT NULL,          -- shopify | meta | tiktok | google
    name        TEXT NOT NULL,
    objective   TEXT,
    daily_budget REAL NOT NULL,
    started_on  TEXT NOT NULL,
    ended_on    TEXT,
    status      TEXT NOT NULL,
    env         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ad_metrics (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id   TEXT NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
    day           TEXT NOT NULL,
    impressions   INTEGER NOT NULL,
    clicks        INTEGER NOT NULL,
    conversions   INTEGER NOT NULL,
    spend         REAL NOT NULL,
    revenue       REAL NOT NULL,
    env           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS integrations (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    kind          TEXT NOT NULL,
    store_id      TEXT,
    status        TEXT NOT NULL,        -- ok | degraded | error | disconnected
    latency_ms    INTEGER,
    error_rate    REAL NOT NULL DEFAULT 0,
    last_sync     TEXT,
    token_expires TEXT,
    env           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agents (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    role          TEXT NOT NULL,
    layer         TEXT NOT NULL DEFAULT 'v1',  -- v1 (exécution) | v2 (BI)
    system_prompt TEXT NOT NULL,
    model         TEXT NOT NULL,
    tools         TEXT NOT NULL,        -- JSON array
    status        TEXT NOT NULL,        -- active | paused | failing
    created_at    TEXT NOT NULL,
    env           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_runs (
    id            TEXT PRIMARY KEY,
    agent_id      TEXT NOT NULL REFERENCES agents(id),
    mission_id    TEXT,
    started_at    TEXT NOT NULL,
    status        TEXT NOT NULL,        -- success | failed | running
    latency_ms    INTEGER NOT NULL,
    tokens        INTEGER NOT NULL,
    cost_usd      REAL NOT NULL,
    summary       TEXT
);

CREATE TABLE IF NOT EXISTS missions (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL,
    objective     TEXT NOT NULL,
    agent_ids     TEXT NOT NULL,        -- JSON array
    priority      TEXT NOT NULL,
    due_at        TEXT,
    token_budget  INTEGER NOT NULL,
    token_used    INTEGER NOT NULL DEFAULT 0,
    status        TEXT NOT NULL,        -- draft|awaiting_approval|running|paused|done|cancelled|failed
    created_by    TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    env           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mission_events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    mission_id    TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
    at            TEXT NOT NULL,
    kind          TEXT NOT NULL,
    message       TEXT NOT NULL,
    actor         TEXT
);

CREATE TABLE IF NOT EXISTS workflows (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    description   TEXT,
    trigger       TEXT NOT NULL,        -- JSON {type, config}
    nodes         TEXT NOT NULL,        -- JSON [{id,type,label,config,x,y}]
    edges         TEXT NOT NULL,        -- JSON [{from,to}]
    status        TEXT NOT NULL,        -- active | draft | paused
    last_run_at   TEXT,
    env           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_runs (
    id            TEXT PRIMARY KEY,
    workflow_id   TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    started_at    TEXT NOT NULL,
    status        TEXT NOT NULL,        -- success | failed | running | simulated
    log           TEXT NOT NULL,        -- JSON [{node,status,ms,detail}]
    env           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
    id            TEXT PRIMARY KEY,
    kind          TEXT NOT NULL,        -- revenue_drop | low_stock | integration | agent | budget
    severity      TEXT NOT NULL,        -- info | warning | critical
    title         TEXT NOT NULL,
    body          TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    read          INTEGER NOT NULL DEFAULT 0,
    link          TEXT,
    env           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS approval_requests (
    id            TEXT PRIMARY KEY,
    action        TEXT NOT NULL,
    params        TEXT NOT NULL,        -- JSON
    justification TEXT NOT NULL,
    expected_impact TEXT,
    risk          TEXT NOT NULL,        -- low | medium | high
    requested_by  TEXT NOT NULL,        -- user id ou agent id
    requested_at  TEXT NOT NULL,
    status        TEXT NOT NULL,        -- pending | approved | rejected | changes_requested
    decided_by    TEXT,
    decided_at    TEXT,
    decision_note TEXT,
    env           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    role          TEXT NOT NULL,        -- owner|admin|manager|analyst|operator|viewer
    stores        TEXT NOT NULL,        -- JSON array ; ["*"] = tous
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    at            TEXT NOT NULL,
    actor         TEXT NOT NULL,
    action        TEXT NOT NULL,
    target        TEXT,
    env           TEXT NOT NULL,
    detail        TEXT
);

CREATE TABLE IF NOT EXISTS app_state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
    id            TEXT PRIMARY KEY,
    customer_id   TEXT,
    subject       TEXT NOT NULL,
    body          TEXT NOT NULL,
    priority      TEXT NOT NULL,
    status        TEXT NOT NULL,        -- open | ai_drafted | escalated | closed
    ai_reply      TEXT,
    created_at    TEXT NOT NULL,
    env           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    status      TEXT NOT NULL,          -- todo | doing | review | done
    assignee    TEXT,
    priority    TEXT NOT NULL,
    due_at      TEXT,
    created_by  TEXT NOT NULL,
    env         TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_env_date ON orders(env, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_store ON orders(store_id);
CREATE INDEX IF NOT EXISTS idx_ad_metrics_day ON ad_metrics(env, day);
CREATE INDEX IF NOT EXISTS idx_runs_agent ON agent_runs(agent_id);
CREATE INDEX IF NOT EXISTS idx_events_mission ON mission_events(mission_id);
"""


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db() -> None:
    conn = connect()
    try:
        conn.executescript(SCHEMA)
        conn.commit()
    finally:
        conn.close()


def query(sql: str, params: Iterable[Any] = ()) -> list[dict]:
    conn = connect()
    try:
        cur = conn.execute(sql, tuple(params))
        return [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()


def query_one(sql: str, params: Iterable[Any] = ()) -> dict | None:
    rows = query(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: Iterable[Any] = ()) -> int:
    conn = connect()
    try:
        cur = conn.execute(sql, tuple(params))
        conn.commit()
        return cur.lastrowid or cur.rowcount
    finally:
        conn.close()


def get_state(key: str, default: str = "") -> str:
    row = query_one("SELECT value FROM app_state WHERE key = ?", (key,))
    return row["value"] if row else default


def set_state(key: str, value: str) -> None:
    execute(
        "INSERT INTO app_state(key, value) VALUES(?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )
