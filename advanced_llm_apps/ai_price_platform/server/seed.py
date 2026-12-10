"""Génération du jeu de données AiPrice.

Deux environnements strictement séparés :
  * `prod` — données « réelles » (volumes et marges crédibles, connecteurs complets)
  * `sim`  — données simulées (volumes plus faibles, un connecteur volontairement en
             erreur, campagnes de test) : sert au mode Simulation de la V1.

Le générateur est déterministe (graine fixe) : relancer `python -m server.seed --force`
reproduit exactement le même état, ce qui rend les tests de cohérence reproductibles.
"""
from __future__ import annotations

import json
import random
import uuid
from datetime import date, datetime, timedelta, timezone

from . import db

RNG = random.Random(20261210)
TODAY = date(2026, 12, 10)
DAYS = 120


def _iso(d: date, hour: int = 12) -> str:
    return datetime(d.year, d.month, d.day, hour, RNG.randint(0, 59), tzinfo=timezone.utc).isoformat()


def _uid(prefix: str) -> str:
    return f"{prefix}_{uuid.UUID(int=RNG.getrandbits(128)).hex[:10]}"


BRANDS = {
    "prod": [
        ("br_oak", "Oak & Linen", "Prêt-à-porter minimaliste, coton bio"),
        ("br_nova", "Nova Athletics", "Équipement sportif premium"),
        ("br_lum", "Lumière Skincare", "Soins visage clean beauty"),
    ],
    "sim": [
        ("br_test", "Demo Brand", "Marque fictive utilisée en mode Simulation"),
    ],
}

STORES = {
    "prod": [
        ("st_oak_fr", "Oak & Linen FR", "br_oak", "shopify", "EUR", "France", "active"),
        ("st_oak_us", "Oak & Linen US", "br_oak", "shopify", "USD", "États-Unis", "active"),
        ("st_nova_eu", "Nova Athletics EU", "br_nova", "woocommerce", "EUR", "UE", "active"),
        ("st_lum_fr", "Lumière Skincare FR", "br_lum", "shopify", "EUR", "France", "active"),
    ],
    "sim": [
        ("st_sim_1", "Boutique de démonstration", "br_test", "shopify", "EUR", "France", "active"),
    ],
}

FX = {"EUR": 1.08, "USD": 1.0}

PRODUCTS = {
    "prod": [
        ("pd_chemise", "OL-CHM-01", "Chemise lin blanc", "br_oak", "st_oak_fr", 41.0, 89.0, 142, 40),
        ("pd_pantalon", "OL-PNT-02", "Pantalon fluide beige", "br_oak", "st_oak_fr", 52.0, 109.0, 61, 30),
        ("pd_robe", "OL-ROB-03", "Robe midi noire", "br_oak", "st_oak_fr", 58.0, 129.0, 12, 25),
        ("pd_manteau", "OL-MTC-04", "Manteau laine recyclée", "br_oak", "st_oak_fr", 119.0, 249.0, 34, 15),
        ("pd_tee", "OL-TEE-05", "T-shirt coton bio", "br_oak", "st_oak_us", 17.0, 39.0, 210, 60),
        ("pd_short", "NA-SHT-01", "Short running Pro", "br_nova", "st_nova_eu", 26.0, 59.0, 88, 40),
        ("pd_legging", "NA-LEG-02", "Legging compression", "br_nova", "st_nova_eu", 31.0, 69.0, 7, 35),
        ("pd_chaussure", "NA-CHS-03", "Chaussure trail carbone", "br_nova", "st_nova_eu", 108.0, 189.0, 51, 20),
        ("pd_serum", "LU-SER-01", "Sérum vitamine C", "br_lum", "st_lum_fr", 12.0, 42.0, 320, 80),
        ("pd_creme", "LU-CRM-02", "Crème hydratante nuit", "br_lum", "st_lum_fr", 14.0, 48.0, 18, 70),
    ],
    "sim": [
        ("pd_sim_a", "SIM-A", "Produit de démonstration A", "br_test", "st_sim_1", 19.0, 49.0, 50, 20),
        ("pd_sim_b", "SIM-B", "Produit de démonstration B", "br_test", "st_sim_1", 30.0, 79.0, 9, 20),
    ],
}

FIRST = ["Amine", "Claire", "Luca", "Sofia", "Noah", "Inès", "Marc", "Léa", "Youssef", "Emma", "Hugo", "Nina"]
LAST = ["Bennani", "Dupont", "Rossi", "García", "Miller", "Haddad", "Leroy", "Moreau", "El Amrani", "Schmidt"]

CHANNELS = ["Shopify", "Shopify", "Shopify", "Meta Ads", "TikTok Ads", "Google Ads", "Email", "Direct"]

CAMPAIGNS = [
    ("cmp_oak_meta", "st_oak_fr", "meta", "Meta – Prospection Bamboo", "conversions", 180.0),
    ("cmp_oak_goog", "st_oak_fr", "google", "Google – Search Marque", "conversions", 120.0),
    ("cmp_oak_tiktok", "st_oak_fr", "tiktok", "TikTok – Robe midi UGC", "conversions", 90.0),
    ("cmp_us_meta", "st_oak_us", "meta", "Meta US – Retargeting 7j", "conversions", 140.0),
    ("cmp_nova_meta", "st_nova_eu", "meta", "Meta – Trail Spring", "conversions", 160.0),
    ("cmp_nova_goog", "st_nova_eu", "google", "Google – Performance Max", "conversions", 110.0),
    ("cmp_lum_tiktok", "st_lum_fr", "tiktok", "TikTok – Sérum Avant/Après", "conversions", 80.0),
]

INTEGRATIONS = [
    ("int_shopify_oak", "Shopify – Oak & Linen FR", "shopify", "st_oak_fr", "ok", 148, 0.002),
    ("int_shopify_us", "Shopify – Oak & Linen US", "shopify", "st_oak_us", "ok", 201, 0.004),
    ("int_woo_nova", "WooCommerce – Nova EU", "woocommerce", "st_nova_eu", "degraded", 1840, 0.071),
    ("int_meta", "Meta Ads", "ads", None, "ok", 412, 0.012),
    ("int_tiktok", "TikTok Ads", "ads", None, "ok", 688, 0.019),
    ("int_google", "Google Ads", "ads", None, "error", None, 0.34),
    ("int_email", "SMTP – Transactionnel", "email", None, "ok", 95, 0.0),
    ("int_klaviyo", "Klaviyo – CRM", "crm", None, "ok", 233, 0.006),
]


def _users() -> list[tuple]:
    now = "2026-01-15T09:00:00+00:00"
    return [
        ("us_owner", "Yasmine Ait Ali", "yasmine@aiprice.io", "owner", ["*"], now),
        ("us_admin", "Thomas Bernard", "thomas@aiprice.io", "admin", ["*"], now),
        ("us_mgr", "Sarah Cohen", "sarah@aiprice.io", "manager", ["st_oak_fr", "st_oak_us"], now),
        ("us_analyst", "Karim Idrissi", "karim@aiprice.io", "analyst", ["*"], now),
        ("us_ops", "Lucie Martin", "lucie@aiprice.io", "operator", ["st_nova_eu"], now),
        ("us_viewer", "Comité de direction", "board@aiprice.io", "viewer", ["*"], now),
    ]


def _agents(env: str) -> list[tuple]:
    now = "2026-02-01T10:00:00+00:00"
    base = [
        ("ag_exec", "Executive Agent", "Synthèse exécutive & alertes", "v1", "active",
         "Tu produis la synthèse quotidienne des KPIs. Tu ne cites que les chiffres fournis par l'outil BI.",
         ["bi.query", "reports.generate"], 0.92),
        ("ag_marketing", "Marketing Agent", "Optimisation des campagnes Ads", "v1", "active",
         "Tu analyses les performances publicitaires et proposes des arbitrages budgétaires soumis à approbation.",
         ["ads.read", "ads.propose_budget", "approvals.request"], 0.81),
        ("ag_seo", "SEO Agent", "Contenu & SEO catalogue", "v1", "paused", "Tu rédiges des descriptions produits SEO-friendly.", ["catalog.write"], 0.64),
        ("ag_ops", "Operations Agent", "Stocks & réassort", "v2", "active",
         "Tu surveilles les niveaux de stock et crées des tâches de réassort.", ["inventory.read", "tasks.write"], 0.88),
        ("ag_analyst", "Business Analyst Agent", "Q&A data en langage naturel", "v2", "active",
         "Tu réponds uniquement à partir des données BI. Chaque chiffre doit citer sa source.", ["bi.query"], 0.95),
        ("ag_finance", "Finance Agent", "P&L et marge", "v2", "failing",
         "Tu produis des analyses de marge et détectes les dérives de coûts.", ["finance.read"], 0.57),
        ("ag_support", "Support Agent", "Tri et réponse tickets", "v2", "active",
         "Tu classes les tickets et proposes une réponse, sans jamais promettre de remboursement.", ["tickets.read", "tickets.draft"], 0.86),
    ]
    out = []
    for aid, name, role, layer, status, prompt, tools, _succ in base:
        out.append((f"{aid}_{env}", name, role, layer, prompt, "gpt-4.1-mini", json.dumps(tools), status, now, env))
    return out


def _seed_orders(env: str, stores: list[tuple], products: list[tuple]) -> tuple[int, int]:
    customers = []
    for i in range(140 if env == "prod" else 25):
        cid = f"cu_{env}_{i:04d}"
        name = f"{RNG.choice(FIRST)} {RNG.choice(LAST)}"
        customers.append((cid, name, f"client{i}@example.com", RNG.choice(["FR", "US", "BE", "ES", "MA"]),
                          _iso(TODAY - timedelta(days=RNG.randint(120, 900)), 9), env))
    conn = db.connect()
    try:
        conn.executemany(
            "INSERT INTO customers(id,name,email,country,created_at,env) VALUES (?,?,?,?,?,?)", customers)
        conn.commit()
    finally:
        conn.close()

    prods_by_store: dict[str, list[tuple]] = {}
    for p in products:
        prods_by_store.setdefault(p[4], []).append(p)

    order_rows, item_rows = [], []
    for d in range(DAYS):
        day = TODAY - timedelta(days=DAYS - 1 - d)
        weekday = day.weekday()
        seasonal = 1.0 + (0.28 if weekday in (4, 5) else 0.0) + (0.35 if day.month == 11 else 0.0)
        # tendance : légère croissance puis creux fin novembre (matière à analyse)
        growth = 0.85 + 0.35 * (d / DAYS)
        dip = 0.72 if d > DAYS - 12 else 1.0
        n = int(RNG.uniform(8, 18) * seasonal * growth * dip * (1.0 if env == "prod" else 0.25))
        for _ in range(n):
            store = RNG.choice(stores)
            store_id, store_currency = store[0], store[4]
            catalog = prods_by_store.get(store_id) or products
            if not catalog:
                continue
            lines = RNG.sample(catalog, k=min(len(catalog), RNG.choice([1, 1, 2, 2, 3])))
            gross = disc = cogs = 0.0
            oid = _uid("or")
            for p in lines:
                qty = RNG.choice([1, 1, 1, 2, 2, 3])
                unit_price = p[6] * (1 - (0.10 if RNG.random() < 0.22 else 0))
                gross += unit_price * qty
                cogs += p[5] * qty
                item_rows.append((oid, p[0], qty, round(unit_price, 2), p[5]))
            if RNG.random() < 0.25:
                disc = round(gross * RNG.choice([0.10, 0.15, 0.20]), 2)
            refund = round(gross * 0.35, 2) if RNG.random() < 0.035 else 0.0
            shipping = 0.0 if gross > 120 else 4.9
            tax = round((gross - disc) * 0.20, 2)
            status = "refunded" if refund else ("fulfilled" if d < DAYS - 3 else "processing")
            order_rows.append((
                oid, store_id, RNG.choice(customers)[0], _iso(day, RNG.randint(6, 22)), status,
                RNG.choice(CHANNELS), store_currency, FX[store_currency],
                round(gross, 2), disc, refund, shipping, tax, round(cogs, 2), env,
            ))
    conn = db.connect()
    try:
        conn.executemany(
            "INSERT INTO orders(id,store_id,customer_id,created_at,status,channel,currency,fx_to_usd,"
            "gross,discount,refunds,shipping,tax,cogs,env) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            order_rows)
        conn.executemany(
            "INSERT INTO order_items(order_id,product_id,qty,unit_price,unit_cost) VALUES (?,?,?,?,?)",
            item_rows)
        conn.commit()
    finally:
        conn.close()
    return len(order_rows), len(item_rows)


def _seed_ads(env: str) -> None:
    conn = db.connect()
    try:
        for cid, store, platform, name, objective, budget in CAMPAIGNS:
            if env == "sim" and cid not in ("cmp_oak_meta", "cmp_lum_tiktok"):
                continue
            c = (f"{cid}_{env}", store if env == "prod" else "st_sim_1", platform, name, objective,
                 budget, _iso(TODAY - timedelta(days=DAYS), 8), None, "active", env)
            conn.execute(
                "INSERT INTO ad_campaigns(id,store_id,platform,name,objective,daily_budget,started_on,"
                "ended_on,status,env) VALUES (?,?,?,?,?,?,?,?,?,?)", c)
            # rupture Google Ads à partir de J-18 (source de l'alerte + intégration en erreur)
            broken_from = DAYS - 18 if platform == "google" else None
            rows = []
            for d in range(DAYS):
                if broken_from is not None and d >= broken_from:
                    continue
                day = TODAY - timedelta(days=DAYS - 1 - d)
                week = 1.0 + (0.22 if day.weekday() in (4, 5) else 0)
                spend = round(budget * RNG.uniform(0.72, 1.08) * week * (1 if env == "prod" else 0.2), 2)
                cpc = RNG.uniform(0.35, 1.15)
                clicks = max(1, int(spend / cpc))
                ctr = RNG.uniform(0.008, 0.032)
                impressions = int(clicks / ctr)
                cvr = RNG.uniform(0.012, 0.045)
                conversions = max(0, int(clicks * cvr))
                aov = RNG.uniform(45, 135)
                revenue = round(conversions * aov, 2)
                rows.append((f"{cid}_{env}", day.isoformat(), impressions, clicks, conversions,
                             spend, revenue, env))
            conn.executemany(
                "INSERT INTO ad_metrics(campaign_id,day,impressions,clicks,conversions,spend,revenue,env) "
                "VALUES (?,?,?,?,?,?,?,?)", rows)
        conn.commit()
    finally:
        conn.close()


def _seed_ops(env: str) -> None:
    import random as _r
    now = datetime(2026, 12, 10, 8, 0, tzinfo=timezone.utc)

    integrations = []
    for iid, name, kind, store, status, latency, err in INTEGRATIONS:
        if env == "sim" and iid not in ("int_shopify_oak", "int_meta"):
            continue
        st = status
        if env == "sim":
            st = "ok" if status == "ok" else "degraded"
        integrations.append((f"{iid}_{env}", name, kind, store, st, latency, err,
                             (now - timedelta(minutes=_r.randint(1, 60))).isoformat(),
                             (now + timedelta(days=_r.randint(3, 40))).isoformat(), env))
    conn = db.connect()
    try:
        conn.executemany(
            "INSERT INTO integrations(id,name,kind,store_id,status,latency_ms,error_rate,last_sync,"
            "token_expires,env) VALUES (?,?,?,?,?,?,?,?,?,?)", integrations)

        missions = [
            ("ms_1204", "Relancer la rentabilité de la collection Automne",
             "Identifier les 3 leviers de marge les plus rapides sur la collection Automne et préparer un plan d'action chiffré.",
             ["ag_exec", "ag_finance"], "high", None, 180000, 62000, "running", "us_owner"),
            ("ms_1205", "Réduire le CAC sur TikTok FR",
             "Le CAC TikTok a augmenté de 22 % sur 14 jours. Proposer un nouveau découpage d'audiences et un budget cible.",
             ["ag_marketing"], "high", None, 90000, 41000, "awaiting_approval", "us_mgr"),
            ("ms_1206", "Audit des stocks à risque de rupture",
             "Lister les SKU sous le seuil d'alerte et générer les tâches de réassort avec fournisseurs.",
             ["ag_ops"], "medium", None, 60000, 60000, "done", "us_ops"),
            ("ms_1207", "Synthèse exécutive hebdomadaire",
             "Produire la synthèse exécutive de la semaine : CA, marge, ROAS, alertes, 3 recommandations.",
             ["ag_analyst"], "low", None, 40000, 18000, "paused", "us_analyst"),
            ("ms_1208", "Préparer la campagne Black Friday",
             "Construire le plan média Black Friday (canaux, budgets, créas) et demander validation.",
             ["ag_marketing", "ag_seo"], "high", None, 220000, 0, "draft", "us_mgr"),
        ]
        for mid, title, obj, agents, prio, due, budget, used, status, by in missions:
            conn.execute(
                "INSERT INTO missions(id,title,objective,agent_ids,priority,due_at,token_budget,token_used,"
                "status,created_by,created_at,env) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (f"{mid}_{env}", title, obj, json.dumps([a if env == 'prod' else a for a in agents]),
                 prio, due, budget, used if env == "prod" else int(used * 0.2), status, by,
                 (now - timedelta(days=_r.randint(0, 4))).isoformat(), env))
        if env == "prod":
            ev = []
            for i, (msg, kind) in enumerate([
                ("Mission créée et objectifs parsés", "created"),
                ("Agent Executive Agent assigné", "assigned"),
                ("BizDev : lecture du P&L Novembre", "tool_call"),
                ("Finance Agent : calcul de marge par SKU", "tool_call"),
                ("Détection : marge robe midi -8 pts (coût laine +14 %)", "insight"),
                ("Proposition : renégocier le fournisseur ou re-pricer de +6 %", "insight"),
            ]):
                ev.append((f"ms_1204_{env}", (now - timedelta(minutes=90 - i * 12)).isoformat(), kind, msg, "ag_exec_prod"))
            conn.executemany(
                "INSERT INTO mission_events(mission_id,at,kind,message,actor) VALUES (?,?,?,?,?)", ev)

        agents = _agents(env)
        conn.executemany(
            "INSERT INTO agents(id,name,role,layer,system_prompt,model,tools,status,created_at,env) "
            "VALUES (?,?,?,?,?,?,?,?,?,?)", agents)

        runs = []
        success = {"ag_exec": 0.94, "ag_marketing": 0.83, "ag_seo": 0.71, "ag_ops": 0.9,
                   "ag_analyst": 0.96, "ag_finance": 0.55, "ag_support": 0.88}
        for aid, *_rest in agents:
            base = aid.rsplit("_", 1)[0]
            rate = success.get(base, 0.85)
            for i in range(14 if env == "prod" else 4):
                ok = RNG.random() < rate
                latency = RNG.randint(1200, 9000)
                tokens = RNG.randint(2000, 26000)
                runs.append((
                    f"run_{uuid.UUID(int=RNG.getrandbits(128)).hex[:12]}", aid, None,
                    (now - timedelta(hours=RNG.randint(1, 240))).isoformat(),
                    "success" if ok else "failed", latency, tokens,
                    round(tokens * 0.0000023, 4),
                    "Exécution terminée" if ok else "Timeout du connecteur Google Ads",
                ))
        conn.executemany(
            "INSERT INTO agent_runs(id,agent_id,mission_id,started_at,status,latency_ms,tokens,cost_usd,summary) "
            "VALUES (?,?,?,?,?,?,?,?,?)", runs)

        workflows = [
            ("wf_stock", "Alerte stock bas → tâche + approbation",
             "Déclenché quand un SKU passe sous son seuil : crée une tâche de réassort et notifie le manager.",
             json.dumps({"type": "event", "config": {"event": "inventory.low_stock"}}),
             json.dumps([
                 {"id": "n1", "type": "trigger", "label": "Événement stock bas", "x": 60, "y": 160, "config": {"event": "inventory.low_stock"}},
                 {"id": "n2", "type": "condition", "label": "Stock < seuil", "x": 300, "y": 160, "config": {"expr": "stock <= reorder_at"}},
                 {"id": "n3", "type": "agent", "label": "Operations Agent", "x": 540, "y": 90, "config": {"agent": "Operations Agent"}},
                 {"id": "n4", "type": "approval", "label": "Validation manager", "x": 540, "y": 250, "config": {"risk": "medium"}},
                 {"id": "n5", "type": "action", "label": "Créer tâche Kanban", "x": 800, "y": 160, "config": {"api": "POST /api/tasks"}},
                 {"id": "n6", "type": "notify", "label": "Notifier #ops", "x": 1040, "y": 160, "config": {"channel": "slack"}},
             ]),
             json.dumps([{"from": "n1", "to": "n2"}, {"from": "n2", "to": "n3"}, {"from": "n3", "to": "n4"},
                         {"from": "n4", "to": "n5"}, {"from": "n5", "to": "n6"}]),
             "active", (now - timedelta(hours=3)).isoformat()),
            ("wf_budget", "Dérive de budget pub → demande d'approbation",
             "Si le spend quotidien dépasse 120 % du budget pendant 2 jours, l'agent Marketing prépare un arbitrage.",
             json.dumps({"type": "schedule", "config": {"cron": "0 7 * * *"}}),
             json.dumps([
                 {"id": "n1", "type": "trigger", "label": "Chaque matin 07:00", "x": 60, "y": 160, "config": {"cron": "0 7 * * *"}},
                 {"id": "n2", "type": "action", "label": "Lire spend J-2", "x": 300, "y": 160, "config": {"api": "GET /api/ads/summary"}},
                 {"id": "n3", "type": "condition", "label": "Dérive > 20 %", "x": 540, "y": 160, "config": {"expr": "spend > budget*1.2"}},
                 {"id": "n4", "type": "agent", "label": "Marketing Agent", "x": 780, "y": 160, "config": {"agent": "Marketing Agent"}},
                 {"id": "n5", "type": "approval", "label": "Approbation budget", "x": 1020, "y": 160, "config": {"risk": "high"}},
             ]),
             json.dumps([{"from": "n1", "to": "n2"}, {"from": "n2", "to": "n3"}, {"from": "n3", "to": "n4"},
                         {"from": "n4", "to": "n5"}]),
             "active", (now - timedelta(days=1)).isoformat()),
            ("wf_report", "Rapport hebdo lundi 08:00",
             "Génère le rapport exécutif hebdomadaire et l'envoie au comité de direction.",
             json.dumps({"type": "schedule", "config": {"cron": "0 8 * * 1"}}),
             json.dumps([
                 {"id": "n1", "type": "trigger", "label": "Lundi 08:00", "x": 60, "y": 160, "config": {"cron": "0 8 * * 1"}},
                 {"id": "n2", "type": "action", "label": "Agréger KPI 7j", "x": 300, "y": 160, "config": {"api": "GET /api/kpis"}},
                 {"id": "n3", "type": "agent", "label": "Business Analyst Agent", "x": 540, "y": 160, "config": {"agent": "Business Analyst Agent"}},
                 {"id": "n4", "type": "action", "label": "Générer PDF", "x": 780, "y": 160, "config": {"api": "POST /api/reports"}},
                 {"id": "n5", "type": "notify", "label": "Envoyer email CODIR", "x": 1020, "y": 160, "config": {"channel": "email"}},
             ]),
             json.dumps([{"from": "n1", "to": "n2"}, {"from": "n2", "to": "n3"}, {"from": "n3", "to": "n4"},
                         {"from": "n4", "to": "n5"}]),
             "active", (now - timedelta(days=2)).isoformat()),
            ("wf_support", "Ticket entrant → réponse IA → escalade",
             "Classe le ticket, propose une réponse IA, escalade si le client est mécontent.",
             json.dumps({"type": "webhook", "config": {"path": "/webhooks/tickets"}}),
             json.dumps([
                 {"id": "n1", "type": "trigger", "label": "Webhook ticket", "x": 60, "y": 160, "config": {"path": "/webhooks/tickets"}},
                 {"id": "n2", "type": "agent", "label": "Support Agent", "x": 300, "y": 160, "config": {"agent": "Support Agent"}},
                 {"id": "n3", "type": "condition", "label": "Sentiment négatif ?", "x": 540, "y": 160, "config": {"expr": "sentiment < -0.3"}},
                 {"id": "n4", "type": "notify", "label": "Escalader humain", "x": 780, "y": 80, "config": {"channel": "email"}},
                 {"id": "n5", "type": "action", "label": "Envoyer réponse", "x": 780, "y": 250, "config": {"api": "POST /api/tickets/reply"}},
             ]),
             json.dumps([{"from": "n1", "to": "n2"}, {"from": "n2", "to": "n3"}, {"from": "n3", "to": "n4"},
                         {"from": "n3", "to": "n5"}]),
             "draft", None),
        ]
        conn.executemany(
            "INSERT INTO workflows(id,name,description,trigger,nodes,edges,status,last_run_at,env) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            [(f"{w[0]}_{env}", w[1], w[2], w[3], w[4], w[5], w[6], w[7], env) for w in workflows])

        wfruns = [
            (f"wfr_{env}_1", f"wf_stock_{env}", (now - timedelta(hours=3)).isoformat(), "success",
             json.dumps([
                 {"node": "Événement stock bas", "status": "ok", "ms": 4, "detail": "pd_legging stock 7 <= 35"},
                 {"node": "Stock < seuil", "status": "ok", "ms": 2, "detail": "condition vraie"},
                 {"node": "Operations Agent", "status": "ok", "ms": 2410, "detail": "Réassort suggéré : 120 unités"},
                 {"node": "Validation manager", "status": "ok", "ms": 3600000, "detail": "approuvé par Sarah Cohen"},
                 {"node": "Créer tâche Kanban", "status": "ok", "ms": 87, "detail": "tk_882"},
                 {"node": "Notifier #ops", "status": "ok", "ms": 240, "detail": "message envoyé"},
             ]), env),
            (f"wfr_{env}_2", f"wf_budget_{env}", (now - timedelta(days=1)).isoformat(), "failed",
             json.dumps([
                 {"node": "Chaque matin 07:00", "status": "ok", "ms": 3, "detail": ""},
                 {"node": "Lire spend J-2", "status": "ok", "ms": 120, "detail": "1 842 €"},
                 {"node": "Dérive > 20 %", "status": "ok", "ms": 1, "detail": "1 842 > 1 440"},
                 {"node": "Marketing Agent", "status": "failed", "ms": 30000, "detail": "timeout du LLM"},
             ]), env),
        ]
        conn.executemany(
            "INSERT INTO workflow_runs(id,workflow_id,started_at,status,log,env) VALUES (?,?,?,?,?,?)", wfruns)

        alerts = [
            ("al_1", "revenue_drop", "critical", "CA en baisse de 12 % sur 7 jours",
             "Le CA (7 j vs 7 j précédents) recule de 12 %. La chute est concentrée sur Oak & Linen FR et corrélée à l'arrêt des campagnes Google Ads.", 0, "/analytics"),
            ("al_2", "low_stock", "warning", "2 SKU sous le seuil d'alerte",
             "Legging compression (7 unités) et Robe midi noire (12 unités) sont sous le seuil. Réassort estimé à 4 jours.", 0, "/operations"),
            ("al_3", "integration", "critical", "Google Ads : authentification expirée",
             "L'API Google Ads renvoie des erreurs 401 depuis 18 jours. Les métriques publicitaires Google sont figées.", 0, "/integrations"),
            ("al_4", "agent", "warning", "Finance Agent en échec répété",
             "Le taux de succès du Finance Agent est de 55 % sur 14 exécutions (timeouts).", 1, "/agents"),
            ("al_5", "budget", "info", "Budget Meta dépassé de 22 % hier",
             "Spend 1 842 € pour un budget de 1 500 €. Une demande d'approbation a été créée.", 1, "/approvals"),
        ]
        if env == "sim":
            alerts = [a for a in alerts if a[0] in ("al_2", "al_5")]
        for aid, kind, sev, title, body, read, link in alerts:
            conn.execute(
                "INSERT INTO alerts(id,kind,severity,title,body,created_at,read,link,env) "
                "VALUES (?,?,?,?,?,?,?,?,?)",
                (f"{aid}_{env}", kind, sev, title, body,
                 (now - timedelta(hours=_r.randint(1, 40))).isoformat(), read, link, env))

        approvals = [
            ("ap_1", "ads.budget_change",
             {"campaign": "TikTok – Robe midi UGC", "from": 90, "to": 140, "platform": "tiktok", "store": "st_oak_fr"},
             "Le ROAS TikTok est à 4,1 sur 7 jours contre 2,3 en moyenne. Augmenter le budget capte la demande avant Noël.",
             "+50 €/jour de spend, +180 €/jour de CA estimé, ROAS prévisionnel 3,4", "medium",
             "ag_marketing_prod", "pending"),
            ("ap_2", "catalog.price_change",
             {"sku": "OL-ROB-03", "from": 129.0, "to": 137.0, "store": "st_oak_fr"},
             "Le coût de la laine a augmenté de 14 %. Un re-prix de +6 % restaure la marge brute à 62 %.",
             "Marge +8 pts, élasticité estimée -2 % de volume", "medium", "ag_finance_prod", "pending"),
            ("ap_3", "ads.pause_campaign",
             {"campaign": "Google – Performance Max", "reason": "API indisponible"},
             "Aucune donnée fiable depuis 18 jours : suspension recommandée pour éviter une dérive silencieuse.",
             "Économie estimée 110 €/jour", "high", "us_mgr", "pending"),
            ("ap_4", "workflow.publish",
             {"workflow": "Alerte stock bas → tâche + approbation"},
             "Workflow testé en simulation sur 3 événements, aucun effet de bord constaté.",
             "Automatise 40 min/semaine de traitement manuel", "low", "us_ops", "approved"),
        ]
        if env == "sim":
            approvals = [a for a in approvals if a[0] in ("ap_4",)]
        for aid, action, params, justif, impact, risk, by, status in approvals:
            decided = status == "approved"
            conn.execute(
                "INSERT INTO approval_requests(id,action,params,justification,expected_impact,risk,requested_by,"
                "requested_at,status,decided_by,decided_at,decision_note,env) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (f"{aid}_{env}", action, json.dumps(params), justif, impact, risk, by,
                 (now - timedelta(hours=_r.randint(2, 30))).isoformat(), status,
                 "us_admin" if decided else None,
                 (now - timedelta(hours=1)).isoformat() if decided else None,
                 "Validé après revue du ROAS 7 j." if decided else None, env))

        tickets = [
            ("tk_1", "Commande #4821 non reçue", "Bonjour, ma commande du 28 novembre n'est toujours pas arrivée. Merci de me tenir informée.", "high", "ai_drafted",
             "Bonjour, nous avons vérifié : votre colis est en cours d'acheminement (transporteur Chronopost, suivi 6A12...). Livraison prévue demain avant 13h. Nous restons disponibles."),
            ("tk_2", "Taille trop petite", "La robe taille petit, je souhaite un échange en M.", "normal", "open", None),
            ("tk_3", "Demande de facture", "Pouvez-vous m'envoyer la facture de la commande #4702 ?", "low", "closed",
             "Bonjour, la facture est en pièce jointe. Bonne journée !"),
        ]
        if env == "sim":
            tickets = []
        for tid, subj, body, prio, status, reply in tickets:
            conn.execute(
                "INSERT INTO tickets(id,customer_id,subject,body,priority,status,ai_reply,created_at,env) "
                "VALUES (?,?,?,?,?,?,?,?,?)",
                (f"{tid}_{env}", "cu_prod_0001" if env == "prod" else None, subj, body, prio, status, reply,
                 (now - timedelta(hours=_r.randint(1, 48))).isoformat(), env))

        tasks = [
            ("tk_882", "Réassort legging compression (120 u.)", "todo", "Lucie Martin", "high", "2026-12-14"),
            ("tk_883", "Renégocier le prix laine fournisseur IT", "doing", "Sarah Cohen", "high", "2026-12-18"),
            ("tk_884", "Brief créa TikTok robe midi v2", "review", "Thomas Bernard", "normal", "2026-12-12"),
            ("tk_885", "Migrer les scripts V1 vers le Workflow Builder", "todo", "Karim Idrissi", "normal", "2026-12-31"),
            ("tk_886", "Documenter le modèle de données unifié", "done", "Thomas Bernard", "low", "2026-12-08"),
        ]
        if env == "sim":
            tasks = [("tk_sim_1", "Tâche de démonstration", "todo", "Demo", "low", "2026-12-20")]
        for tid, title, status, assignee, prio, due in tasks:
            conn.execute(
                "INSERT INTO tasks(id,title,status,assignee,priority,due_at,created_by,env) VALUES (?,?,?,?,?,?,?,?)",
                (f"{tid}_{env}", title, status, assignee, prio, due, "system", env))

        conn.commit()
    finally:
        conn.close()


def seed(force: bool = False) -> None:
    db.init_db()
    if not force and db.get_state("seeded") == "1":
        return
    conn = db.connect()
    try:
        for table in ("order_items", "orders", "ad_metrics", "ad_campaigns", "workflow_runs", "workflows",
                      "mission_events", "missions", "agent_runs", "agents", "approval_requests", "alerts",
                      "tasks", "tickets", "integrations", "products", "customers", "stores", "brands", "users"):
            conn.execute(f"DELETE FROM {table}")
        conn.commit()
    finally:
        conn.close()

    conn = db.connect()
    try:
        conn.executemany(
            "INSERT INTO brands(id,name,description,env) VALUES (?,?,?,?)",
            [(bid, name, desc, env) for env, rows in BRANDS.items() for bid, name, desc in rows])
        conn.executemany(
            "INSERT INTO stores(id,name,brand_id,platform,currency,market,status,env) VALUES (?,?,?,?,?,?,?,?)",
            [(sid, name, bid, plat, cur, mkt, st, env)
             for env, rows in STORES.items() for sid, name, bid, plat, cur, mkt, st in rows])
        conn.executemany(
            "INSERT INTO products(id,sku,name,brand_id,store_id,cost,price,stock,reorder_at,supplier,env) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            [(pid, sku, name, bid, sid, cost, price, stock, reorder, "Fournisseur EU", env)
             for env, rows in PRODUCTS.items() for pid, sku, name, bid, sid, cost, price, stock, reorder in rows])
        conn.executemany(
            "INSERT INTO users(id,name,email,role,stores,created_at) VALUES (?,?,?,?,?,?)",
            [(uid, name, email, role, json.dumps(stores), created) for uid, name, email, role, stores, created in _users()])
        conn.executemany(
            "INSERT INTO integrations(id,name,kind,store_id,status,latency_ms,error_rate,last_sync,token_expires,env) "
            "SELECT ?,?,?,?,?,?,?,?,?,? WHERE 0", [])  # placeholder, rempli dans _seed_ops
        conn.commit()
    finally:
        conn.close()

    for env in ("prod", "sim"):
        stores = STORES[env]
        products = PRODUCTS[env]
        _seed_orders(env, stores, products)
        _seed_ads(env)
        _seed_ops(env)

    db.set_state("seeded", "1")
    db.set_state("env", "prod")
    db.set_state("kill_switch", "off")
    db.set_state("simulation", "off")
    db.set_state("current_user", "us_admin")


if __name__ == "__main__":
    import sys

    seed(force="--force" in sys.argv)
    print(f"Base initialisée : {db.DB_PATH}")
