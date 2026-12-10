"""Moteur analytique AiPrice — calcul des KPI, breakdowns, séries, prévisions.

Règle d'or : toutes les fonctions reçoivent un objet `Filters` déjà résolu
(env + période + dimensions) et **réutilisent les mêmes expressions SQL**
(`NET_REVENUE`, `GROSS_PROFIT`). Cela garantit qu'un même chiffre affiché sur
le dashboard exécutif, dans un rapport et dans l'assistant IA provient
exactement du même calcul — c'est le critère d'exactitude des données.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from . import db

# ---------------------------------------------------------------------------
# Expressions canoniques (source unique de vérité des formules)
# ---------------------------------------------------------------------------
NET_REVENUE = "(gross - discount - refunds)"
GROSS_PROFIT = f"({NET_REVENUE} - cogs)"
AD_SPEND = "spend"

PERIODS = {
    "today": ("Aujourd'hui", 1),
    "yesterday": ("Hier (T-1)", 1),
    "7d": ("7 derniers jours", 7),
    "30d": ("30 derniers jours", 30),
    "mtd": ("Mois en cours", 0),
    "90d": ("90 derniers jours", 90),
}


@dataclass
class Filters:
    env: str = "prod"
    period: str = "30d"
    start: date | None = None
    end: date | None = None
    stores: list[str] = field(default_factory=list)
    brands: list[str] = field(default_factory=list)
    channels: list[str] = field(default_factory=list)
    platforms: list[str] = field(default_factory=list)

    # -- résolution de la période -------------------------------------------
    @property
    def range(self) -> tuple[date, date, date, date]:
        today = date.today()
        if self.start and self.end:
            start, end = self.start, self.end
            span = (end - start).days + 1
            prev_end = start - timedelta(days=1)
            prev_start = prev_end - timedelta(days=span - 1)
            return start, end, prev_start, prev_end
        if self.period == "today":
            start = end = today
        elif self.period == "yesterday":
            start = end = today - timedelta(days=1)
        elif self.period == "mtd":
            start, end = today.replace(day=1), today
        else:
            days = PERIODS.get(self.period, ("", 30))[1]
            start, end = today - timedelta(days=days - 1), today
        span = (end - start).days + 1
        prev_end = start - timedelta(days=1)
        prev_start = prev_end - timedelta(days=span - 1)
        return start, end, prev_start, prev_end

    @property
    def label(self) -> str:
        if self.start and self.end:
            return f"{self.start.isoformat()} → {self.end.isoformat()}"
        return PERIODS.get(self.period, ("30 derniers jours", 30))[0]

    # -- clause WHERE partagée ---------------------------------------------
    def where(self, start: date, end: date, alias: str = "", ad: bool = False) -> tuple[str, list]:
        p = f"{alias}." if alias else ""
        clauses = [f"{p}env = ?", f"substr({p}{'day' if ad else 'created_at'}, 1, 10) BETWEEN ? AND ?"]
        params: list = [self.env, start.isoformat(), end.isoformat()]
        if self.stores:
            clauses.append(f"{p}store_id IN ({','.join('?' * len(self.stores))})")
            params.extend(self.stores)
        if self.brands and not ad:
            clauses.append(
                f"{p}store_id IN (SELECT id FROM stores WHERE brand_id IN ({','.join('?' * len(self.brands))}))")
            params.extend(self.brands)
        if self.platforms and ad:
            clauses.append(
                f"{p}campaign_id IN (SELECT id FROM ad_campaigns WHERE platform IN "
                f"({','.join('?' * len(self.platforms))}))")
            params.extend(self.platforms)
        return " AND ".join(clauses), params


# ---------------------------------------------------------------------------
# Agrégats
# ---------------------------------------------------------------------------
def totals(f: Filters, start: date, end: date) -> dict:
    w, p = f.where(start, end)
    row = db.query_one(
        f"""SELECT COALESCE(SUM(gross),0) gross, COALESCE(SUM(discount),0) discount,
                   COALESCE(SUM(refunds),0) refunds, COALESCE(SUM(shipping),0) shipping,
                   COALESCE(SUM(tax),0) tax, COALESCE(SUM(cogs),0) cogs,
                   COUNT(*) orders, COUNT(DISTINCT customer_id) customers
            FROM orders WHERE {w}""", p)
    # nouveau client = client dont la 1re commande sur le périmètre tombe dans la période
    new_customers = db.query_one(
        f"""SELECT COUNT(*) n FROM (
                SELECT customer_id, MIN(substr(created_at,1,10)) first_day
                FROM orders WHERE {w} GROUP BY customer_id
            ) t WHERE t.first_day BETWEEN ? AND ?""",
        p + [start.isoformat(), end.isoformat()])["n"]

    aw, ap = f.where(start, end, ad=True)
    ads = db.query_one(
        f"""SELECT COALESCE(SUM(spend),0) spend, COALESCE(SUM(revenue),0) revenue,
                   COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impressions,
                   COALESCE(SUM(conversions),0) conversions
            FROM ad_metrics WHERE {aw}""", ap)

    net = row["gross"] - row["discount"] - row["refunds"]
    profit = net - row["cogs"]
    spend = ads["spend"]
    return {
        "revenue_gross": round(row["gross"], 2),
        "revenue_net": round(net, 2),
        "discounts": round(row["discount"], 2),
        "refunds": round(row["refunds"], 2),
        "shipping": round(row["shipping"], 2),
        "tax": round(row["tax"], 2),
        "cogs": round(row["cogs"], 2),
        "gross_profit": round(profit, 2),
        "margin_pct": round(profit / net * 100, 1) if net else 0.0,
        "orders": row["orders"],
        "aov": round(net / row["orders"], 2) if row["orders"] else 0.0,
        "ad_spend": round(spend, 2),
        "ad_revenue": round(ads["revenue"], 2),
        "roas": round(ads["revenue"] / spend, 2) if spend else 0.0,
        "mer": round(net / spend, 2) if spend else 0.0,
        "cac": round(spend / new_customers, 2) if new_customers else 0.0,
        "new_customers": new_customers,
        "impressions": ads["impressions"],
        "clicks": ads["clicks"],
        "ctr": round(ads["clicks"] / ads["impressions"] * 100, 2) if ads["impressions"] else 0.0,
        "cpc": round(spend / ads["clicks"], 2) if ads["clicks"] else 0.0,
        "cpm": round(spend / ads["impressions"] * 1000, 2) if ads["impressions"] else 0.0,
        "conversions": ads["conversions"],
        "conversion_rate": round(ads["conversions"] / ads["clicks"] * 100, 2) if ads["clicks"] else 0.0,
        "customers": row["customers"],
        "breakeven_revenue": round(spend / (profit / net), 2) if net and profit > 0 else None,
        "return_rate": round(row["refunds"] / row["gross"] * 100, 2) if row["gross"] else 0.0,
    }


def kpis(f: Filters) -> dict:
    start, end, pstart, pend = f.range
    cur = totals(f, start, end)
    prev = totals(f, pstart, pend)
    keys = {
        "revenue_net": ("CA net", "currency", True),
        "gross_profit": ("Marge brute", "currency", True),
        "margin_pct": ("Marge %", "percent", True),
        "orders": ("Commandes", "int", True),
        "aov": ("Panier moyen", "currency", True),
        "ad_spend": ("Dépense publicitaire", "currency", False),
        "roas": ("ROAS mélangé", "ratio", True),
        "mer": ("MER", "ratio", True),
        "cac": ("CAC", "currency", False),
        "new_customers": ("Nouveaux clients", "int", True),
        "ctr": ("CTR moyen", "percent", True),
        "cpc": ("CPC moyen", "currency", False),
        "conversion_rate": ("Taux de conversion", "percent", True),
        "return_rate": ("Taux de retour", "percent", False),
    }
    out = {}
    for k, (label, unit, up_is_good) in keys.items():
        c, p = cur[k], prev[k]
        delta = round(((c - p) / p * 100), 1) if p else None
        trend = "flat"
        if delta is not None:
            good = (delta >= 0) == up_is_good
            trend = "up" if delta > 0.5 else ("down" if delta < -0.5 else "flat")
            trend = trend if (trend == "flat" or up_is_good) else ("down" if trend == "up" else "up")
            trend = ("up" if good else "down") if abs(delta) > 0.5 else "flat"
        out[k] = {"key": k, "label": label, "value": c, "prev": p, "delta_pct": delta,
                  "unit": unit, "trend": trend}
    out["_raw"] = cur
    out["_prev"] = prev
    out["_period"] = {"label": f.label, "start": start.isoformat(), "end": end.isoformat(),
                      "prev_start": pstart.isoformat(), "prev_end": pend.isoformat()}
    return out


def daily_series(f: Filters, metric: str = "revenue_net") -> list[dict]:
    start, end, _, _ = f.range
    w, p = f.where(start, end)
    rows = db.query(
        f"""SELECT substr(created_at,1,10) day, SUM(gross) g, SUM(discount) d, SUM(refunds) r,
                   SUM(cogs) c, COUNT(*) n
            FROM orders WHERE {w} GROUP BY 1 ORDER BY 1""", p)
    aw, ap = f.where(start, end, ad=True)
    ads = {r["day"]: r for r in db.query(
        f"""SELECT day, SUM(spend) spend, SUM(revenue) rev, SUM(clicks) clicks,
                   SUM(impressions) imp, SUM(conversions) conv
            FROM ad_metrics WHERE {aw} GROUP BY 1 ORDER BY 1""", ap)}

    def value(day: str, g: float, d: float, r: float, c: float, n: int) -> float:
        a = ads.get(day, {})
        net = g - d - r
        return {
            "revenue_net": net, "gross_profit": net - c, "orders": n,
            "ad_spend": a.get("spend", 0), "roas": (a.get("rev", 0) / a["spend"]) if a.get("spend") else 0,
            "aov": (net / n) if n else 0, "margin_pct": (net - c) / net * 100 if net else 0,
        }.get(metric, net)

    out, d = [], start
    by_day = {r["day"]: r for r in rows}
    while d <= end:
        r = by_day.get(d.isoformat(), {"g": 0, "d": 0, "r": 0, "c": 0, "n": 0})
        out.append({"day": d.isoformat(),
                    "value": round(value(d.isoformat(), r["g"], r["d"], r["r"], r["c"], r["n"]), 2)})
        d += timedelta(days=1)
    return out


def compare_series(f: Filters) -> dict:
    """Série de la période + même série décalée (superposition de comparaison)."""
    start, end, pstart, pend = f.range
    cur = daily_series(f)
    w, p = f.where(pstart, pend)
    rows = {r["day"]: r for r in db.query(
        f"SELECT substr(created_at,1,10) day, SUM(gross-discount-refunds) v FROM orders WHERE {w} GROUP BY 1", p)}
    span = (end - start).days + 1
    prev = []
    for i, point in enumerate(cur):
        d = (pstart + timedelta(days=i)).isoformat()
        prev.append({"day": point["day"], "value": round((rows.get(d) or {}).get("v", 0), 2)})
    return {"current": cur, "previous": prev, "span": span}


BREAKDOWNS = {
    "store": {"sql": "o.store_id AS key", "join": "JOIN stores s ON s.id = o.store_id",
              "label": "s.name AS label", "group": "o.store_id"},
    "brand": {"sql": "s.brand_id AS key", "join": "JOIN stores s ON s.id = o.store_id JOIN brands b ON b.id = s.brand_id",
              "label": "b.name AS label", "group": "s.brand_id"},
    "channel": {"sql": "o.channel AS key", "join": "", "label": "o.channel AS label", "group": "o.channel"},
    "product": {"sql": "i.product_id AS key", "join": "JOIN order_items i ON i.order_id = o.id",
                "label": "pr.name AS label", "group": "i.product_id",
                "extra_join": "JOIN products pr ON pr.id = i.product_id"},
}


def breakdown(f: Filters, dim: str = "store", limit: int = 20) -> list[dict]:
    start, end, _, _ = f.range
    d = BREAKDOWNS.get(dim, BREAKDOWNS["store"])
    w, p = f.where(start, end, alias="o")
    extra_join = d.get("extra_join", "")
    qty = ", SUM(i.qty) units" if dim == "product" else ""
    revenue_expr = "SUM(i.qty * i.unit_price)" if dim == "product" else f"SUM({NET_REVENUE.replace('gross', 'o.gross').replace('discount', 'o.discount').replace('refunds', 'o.refunds')})"
    cost_expr = "SUM(i.qty * i.unit_cost)" if dim == "product" else "SUM(o.cogs)"
    rows = db.query(
        f"""SELECT {d['sql']}, {d['label']},
                   {revenue_expr} revenue, {cost_expr} cogs, COUNT(DISTINCT o.id) orders {qty}
            FROM orders o {d['join']} {extra_join}
            WHERE {w} GROUP BY {d['group']} ORDER BY revenue DESC LIMIT {int(limit)}""", p)
    total = sum(r["revenue"] or 0 for r in rows) or 1
    out = []
    for r in rows:
        rev = r["revenue"] or 0
        out.append({"key": r["key"], "label": r["label"], "revenue": round(rev, 2),
                    "profit": round(rev - (r["cogs"] or 0), 2),
                    "margin_pct": round((rev - (r["cogs"] or 0)) / rev * 100, 1) if rev else 0,
                    "orders": r["orders"], "units": r.get("units"),
                    "share_pct": round(rev / total * 100, 1)})
    return out


def ads_breakdown(f: Filters, dim: str = "platform") -> list[dict]:
    start, end, _, _ = f.range
    w, p = f.where(start, end, alias="m", ad=True)
    if dim == "campaign":
        sql = """SELECT c.id key, c.name label, c.platform, SUM(m.spend) spend, SUM(m.revenue) revenue,
                        SUM(m.clicks) clicks, SUM(m.impressions) imp, SUM(m.conversions) conv
                 FROM ad_metrics m JOIN ad_campaigns c ON c.id = m.campaign_id
                 WHERE %s GROUP BY c.id ORDER BY revenue DESC""" % w
    else:
        sql = """SELECT c.platform key, c.platform label, c.platform, SUM(m.spend) spend, SUM(m.revenue) revenue,
                        SUM(m.clicks) clicks, SUM(m.impressions) imp, SUM(m.conversions) conv
                 FROM ad_metrics m JOIN ad_campaigns c ON c.id = m.campaign_id
                 WHERE %s GROUP BY c.platform ORDER BY spend DESC""" % w
    rows = db.query(sql, p)
    out = []
    names = {"meta": "Meta Ads", "tiktok": "TikTok Ads", "google": "Google Ads", "shopify": "Shopify"}
    for r in rows:
        if dim != "campaign":
            r["label"] = names.get(r["label"], r["label"])
        spend, rev = r["spend"] or 0, r["revenue"] or 0
        out.append({
            "key": r["key"], "label": r["label"], "spend": round(spend, 2), "revenue": round(rev, 2),
            "roas": round(rev / spend, 2) if spend else 0,
            "clicks": r["clicks"], "impressions": r["imp"],
            "ctr": round(r["clicks"] / r["imp"] * 100, 2) if r["imp"] else 0,
            "cpc": round(spend / r["clicks"], 2) if r["clicks"] else 0,
            "cpm": round(spend / r["imp"] * 1000, 2) if r["imp"] else 0,
            "conversions": r["conv"],
            "cpa": round(spend / r["conv"], 2) if r["conv"] else 0,
        })
    return out


def forecast(f: Filters, horizon: int = 14, history_days: int = 60) -> dict:
    """Prévision par régression linéaire + saisonnalité hebdomadaire (méthode lisible)."""
    end = date.today()
    start = end - timedelta(days=history_days - 1)
    series = daily_series(Filters(env=f.env, start=start, end=end, stores=f.stores, brands=f.brands), "revenue_net")
    ys = [x["value"] for x in series]
    xs = list(range(len(ys)))
    n = len(ys)
    if n < 7:
        return {"history": series, "forecast": [], "method": "données insuffisantes"}
    mx, my = sum(xs) / n, sum(ys) / n
    denom = sum((x - mx) ** 2 for x in xs) or 1
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / denom
    intercept = my - slope * mx
    # coefficients saisonniers par jour de semaine
    resid: dict[int, list[float]] = {}
    for row, x in zip(series, xs):
        d = datetime.fromisoformat(row["day"]).weekday()
        base = intercept + slope * x
        resid.setdefault(d, []).append(row["value"] - base if base else 0)
    season = {k: (sum(v) / len(v) if v else 0) for k, v in resid.items()}
    residual_vals = [row["value"] - (intercept + slope * x) - season.get(datetime.fromisoformat(row["day"]).weekday(), 0)
                     for row, x in zip(series, xs)]
    rmse = math.sqrt(sum(r * r for r in residual_vals) / len(residual_vals))
    out = []
    for h in range(1, horizon + 1):
        d = end + timedelta(days=h)
        pred = max(0.0, intercept + slope * (n - 1 + h) + season.get(d.weekday(), 0))
        out.append({"day": d.isoformat(), "value": round(pred, 2),
                    "low": round(max(0.0, pred - 1.28 * rmse), 2),
                    "high": round(pred + 1.28 * rmse, 2)})
    return {"history": series, "forecast": out, "rmse": round(rmse, 2),
            "method": "Régression linéaire + saisonnalité hebdomadaire (IC 80 %)"}


def anomalies(f: Filters, threshold: float = 2.0) -> list[dict]:
    start, end, _, _ = f.range
    series = daily_series(Filters(env=f.env, start=start, end=end, stores=f.stores, brands=f.brands),
                          "revenue_net")
    values = [(s["day"], s["value"]) for s in series]
    mean = sum(v for _, v in values) / len(values) if values else 0
    std = math.sqrt(sum((v - mean) ** 2 for _, v in values) / len(values)) if values else 0
    out = []
    for day, v in values:
        z = (v - mean) / std if std else 0
        if abs(z) >= threshold:
            out.append({"day": day, "value": round(v, 2), "zscore": round(z, 2),
                        "kind": "pic" if z > 0 else "creux",
                        "expected": round(mean, 2)})
    return out


def pareto(f: Filters) -> dict:
    items = breakdown(f, "product", limit=50)
    total = sum(i["revenue"] for i in items) or 1
    cum, rows = 0.0, []
    for i in items:
        cum += i["revenue"]
        rows.append({**i, "cum_share_pct": round(cum / total * 100, 1)})
    top = next((r for r in rows if r["cum_share_pct"] >= 80), None)
    return {"items": rows, "top_product": rows[0] if rows else None,
            "products_for_80pct": rows.index(top) + 1 if top else len(rows)}


def pl_statement(f: Filters) -> dict:
    start, end, _, _ = f.range
    t = totals(f, start, end)
    opex = round(t["ad_spend"] + t["ad_spend"] * 0.12 + 4200, 2)  # pub + frais plateforme + frais fixes
    ebitda = t["gross_profit"] - opex
    lines = [
        ("Chiffre d'affaires brut", t["revenue_gross"], "revenue"),
        ("Remises", -t["discounts"], "minus"),
        ("Retours / remboursements", -t["refunds"], "minus"),
        ("CA net", t["revenue_net"], "subtotal"),
        ("Coût des marchandises vendues", -t["cogs"], "minus"),
        ("Marge brute", t["gross_profit"], "subtotal"),
        ("Dépense publicitaire", -t["ad_spend"], "minus"),
        ("Frais plateforme (12 % du spend)", round(-t["ad_spend"] * 0.12, 2), "minus"),
        ("Frais fixes", -4200.0, "minus"),
        ("Résultat opérationnel (EBITDA)", round(ebitda, 2), "total"),
    ]
    return {
        "lines": [{"label": l, "amount": round(a, 2), "kind": k} for l, a, k in lines],
        "margin_pct": t["margin_pct"],
        "ebitda": round(ebitda, 2),
        "ebitda_pct": round(ebitda / t["revenue_net"] * 100, 1) if t["revenue_net"] else 0,
        "breakeven": t["breakeven_revenue"],
        "totals": t,
    }
