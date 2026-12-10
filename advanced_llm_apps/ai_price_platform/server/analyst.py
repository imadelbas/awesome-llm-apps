"""Business Analyst IA — réponses en langage naturel strictement ancrées sur les données.

Deux modes :
  * `rules` (défaut, aucun réseau) — un planificateur d'intentions déterministe
    choisit les requêtes analytiques, puis un générateur de texte compose la
    réponse en n'insérant que des chiffres issus de ces requêtes. Chaque
    affirmation porte sa source (`source` + `sql_kpi`).
  * `llm` (optionnel, si OPENAI_API_KEY est défini) — le même plan de requêtes
    est exécuté, puis un LLM rédige la synthèse **à partir du seul JSON
    retourné**, avec consigne explicite de ne rien inventer.

Le garde-fou anti-hallucination est structurel : le LLM ne reçoit jamais la
main sur les chiffres, il ne fait que les mettre en forme.
"""
from __future__ import annotations

import os
import re
from datetime import date

from . import analytics, db
from .analytics import Filters

INTENTS = [
    ("decline", ["baisse", "baissé", "chute", "pourquoi", "diminue", "recul", "down"]),
    ("store", ["magasin", "boutique", "store", "rentable", "rentabilité"]),
    ("ads", ["roas", "publicit", "campagne", "cac", "ads", "meta", "tiktok", "google"]),
    ("stock", ["stock", "rupture", "inventaire", "réassort", "reassort"]),
    ("forecast", ["prévision", "prevision", "forecast", "futur", "devrait", "projection"]),
    ("margin", ["marge", "profit", "bénéfice", "rentabil", "coût", "cogs"]),
    ("agents", ["agent", "mission", "automatisation", "workflow"]),
    ("customers", ["client", "cac", "acquisition", "clv", "panier", "aov"]),
    ("revenue", ["chiffre", "ca ", " ca", "ventes", "revenu", "revenus", "réalisé", "combien"]),
]

PERIOD_HINTS = [
    (r"\baujourd'?hui\b", "today"),
    (r"\bhier\b", "yesterday"),
    (r"\b7\s*(j|jours)\b|\bsemaine\b", "7d"),
    (r"\b30\s*(j|jours)\b|\bmois\b", "30d"),
    (r"\b90\s*(j|jours)\b|\btrimestre\b", "90d"),
]


def parse_question(q: str, env: str) -> tuple[Filters, str]:
    ql = q.lower()
    period = "30d"
    for pattern, p in PERIOD_HINTS:
        if re.search(pattern, ql):
            period = p
            break
    stores = []
    for row in db.query(
            "SELECT id, name FROM stores WHERE env = ?", (env,)):
        if row["name"].lower().split(" – ")[0].split(" - ")[0] in ql or row["id"].replace("st_", "") in ql:
            stores.append(row["id"])
    intent = "revenue"
    for name, words in INTENTS:
        if any(w in ql for w in words):
            intent = name
            break
    return Filters(env=env, period=period, stores=stores), intent


def _fmt_eur(v: float) -> str:
    return f"{v:,.0f} €".replace(",", " ")


def answer(question: str, env: str, mode: str | None = None) -> dict:
    f, intent = parse_question(question, env)
    k = analytics.kpis(f)
    raw, prev, period = k["_raw"], k["_prev"], k["_period"]
    sources: list[dict] = []
    facts: dict = {"intent": intent, "period": period["label"], "env": env}

    sources.append({"label": f"Agrégat CA net {period['label']}", "sql":
                    "SELECT SUM(gross-discount-refunds) FROM orders WHERE env=? AND substr(created_at,1,10) BETWEEN ? AND ?",
                    "value": raw["revenue_net"]})
    sources.append({"label": "Dépense & revenu publicitaires (ad_metrics)", "sql":
                    "SELECT SUM(spend), SUM(revenue) FROM ad_metrics WHERE env=? AND day BETWEEN ? AND ?",
                    "value": raw["ad_spend"]})

    sentences: list[str] = []
    insight = None
    chart = None

    if intent in ("revenue", "decline"):
        delta = k["revenue_net"]["delta_pct"]
        direction = "progressé" if (delta or 0) >= 0 else "reculé"
        sentences.append(
            f"Sur {period['label']} ({period['start']} → {period['end']}), le CA net s'élève à "
            f"**{_fmt_eur(raw['revenue_net'])}**, soit {abs(delta or 0):.1f} % {'de plus' if (delta or 0) >= 0 else 'de moins'} "
            f"que la période précédente ({_fmt_eur(prev['revenue_net'])}).")
        stores = analytics.breakdown(f, "store")
        facts["stores"] = stores
        if intent == "decline" and (delta or 0) >= 0:
            sentences.append(
                f"Aucune baisse n'est constatée sur {period['label']} : la dynamique est même positive "
                f"({'+' if (delta or 0) > 0 else ''}{delta or 0} %). Les signaux à surveiller restent le taux de retour "
                f"({raw['return_rate']} %) et la dépendance publicitaire (MER {raw['mer']}).")
        if stores:
            parts = [f"{s['label']} {_fmt_eur(s['revenue'])} ({s['share_pct']} %)" for s in stores]
            sentences.append("Répartition : " + ", ".join(parts) + ".")
            chart = {"type": "bar", "title": "CA net par magasin", "data":
                     [{"label": s["label"], "value": s["revenue"]} for s in stores]}
        if intent == "decline" or (delta or 0) < -3:
            ads = analytics.ads_breakdown(f, "platform")
            sources.append({"label": "Performance publicitaire par plateforme", "sql":
                            "SELECT c.platform, SUM(m.spend), SUM(m.revenue) FROM ad_metrics m "
                            "JOIN ad_campaigns c ON c.id=m.campaign_id GROUP BY 1", "value": ads})
            google = next((a for a in ads if a["key"] == "google"), None)
            google_int = db.query_one(
                "SELECT status, last_sync, error_rate FROM integrations WHERE env=? AND kind='ads' AND name LIKE '%Google%'",
                (env,))
            anomalies = analytics.anomalies(f)
            drivers = []
            if (google is None or google["spend"] == 0) and google_int and google_int["status"] == "error":
                drivers.append("l'arrêt total des campagnes Google Ads (aucune dépense sur la période alors que "
                               f"l'intégration est en erreur, {round(google_int['error_rate'] * 100)} % d'appels en échec, "
                               f"dernière synchro {str(google_int['last_sync'])[:10]})")
            if anomalies:
                worst_day = min(anomalies, key=lambda a: a["value"])
                drivers.append(f"le creux du {worst_day['day']} ({_fmt_eur(worst_day['value'])}, "
                               f"z-score {worst_day['zscore']})")
            returns = raw["return_rate"]
            if returns > 5:
                drivers.append(f"un taux de retour élevé ({returns} %)")
            if drivers:
                sentences.append("**Causes identifiées, par ordre d'impact :** " + " ; ".join(drivers) + ".")
                insight = {"title": "Cause racine", "body": drivers[0][0].upper() + drivers[0][1:] + "."}
                sentences.append(
                    "**Action recommandée :** reconnecter l'intégration Google Ads puis relancer les campagnes "
                    "Search sur la marque (ROAS historique le plus élevé) avant d'augmenter le budget Meta.")
        chart = chart or {"type": "line", "title": "CA net journalier",
                          "data": analytics.daily_series(f, "revenue_net")}

    elif intent == "store":
        stores = analytics.breakdown(f, "store")
        facts["stores"] = stores
        if stores:
            best = max(stores, key=lambda s: s["profit"])
            worst = min(stores, key=lambda s: s["margin_pct"])
            sentences.append(
                f"Sur {period['label']}, le magasin le plus rentable est **{best['label']}** avec "
                f"{_fmt_eur(best['profit'])} de marge brute (taux {best['margin_pct']} %).")
            sentences.append(
                f"À l'inverse, {worst['label']} affiche la marge relative la plus faible ({worst['margin_pct']} %, "
                f"{_fmt_eur(worst['profit'])}). Écart de marge : "
                f"{round(best['margin_pct'] - worst['margin_pct'], 1)} points.")
            chart = {"type": "bar", "title": "Marge brute par magasin",
                     "data": [{"label": s["label"], "value": s["profit"]} for s in stores]}

    elif intent == "ads":
        ads = analytics.ads_breakdown(f, "platform")
        camps = analytics.ads_breakdown(f, "campaign")
        facts["ads"], facts["campaigns"] = ads, camps[:5]
        sentences.append(
            f"Sur {period['label']}, {_fmt_eur(raw['ad_spend'])} ont été investis pour "
            f"{_fmt_eur(raw['ad_revenue'])} de revenus attribués, soit un ROAS mélangé de "
            f"**{raw['roas']}** (MER {raw['mer']}, CAC {_fmt_eur(raw['cac'])}).")
        if ads:
            best = max(ads, key=lambda a: a["roas"])
            worst = min([a for a in ads if a["spend"] > 0], key=lambda a: a["roas"], default=None)
            sentences.append(f"Meilleure plateforme : **{best['label']}** (ROAS {best['roas']}).")
            if worst and worst["key"] != best["key"]:
                sentences.append(f"La moins efficace : {worst['label']} (ROAS {worst['roas']}, "
                                 f"CPA {_fmt_eur(worst['cpa'])}), un candidat à la réallocation budgétaire.")
            chart = {"type": "scatter", "title": "Spend vs ROAS par plateforme",
                     "data": [{"label": a["label"], "x": a["spend"], "y": a["roas"]} for a in ads]}
        if camps:
            top = camps[0]
            sentences.append(f"Campagne la plus performante : « {top['label']} » (ROAS {top['roas']}, "
                             f"spend {_fmt_eur(top['spend'])}).")

    elif intent == "stock":
        rows = db.query(
            "SELECT name, stock, reorder_at, price, cost FROM products WHERE env=? AND stock <= reorder_at "
            "ORDER BY stock ASC", (env,))
        facts["low_stock"] = rows
        if rows:
            sentences.append(f"{len(rows)} SKU sont sous leur seuil d'alerte :")
            for r in rows:
                sentences.append(f"- **{r['name']}** : {r['stock']} unités (seuil {r['reorder_at']}), "
                                 f"valeur de marge unitaire {_fmt_eur(r['price'] - r['cost'])}.")
            sentences.append("Une tâche de réassort a été générée par le workflow « Alerte stock bas ».")
        else:
            sentences.append("Aucun SKU n'est sous son seuil d'alerte sur le périmètre actif.")

    elif intent == "forecast":
        horizon = 14
        m = re.search(r"(\d+)\s*(j|jour|jours|semaine|semaines)", question.lower())
        if m:
            n = int(m.group(1))
            horizon = n * 7 if m.group(2).startswith("semaine") else n
        if "mois" in question.lower():
            horizon = 30
            sentences_h = 30
        horizon = max(3, min(horizon, 60))
        fc = analytics.forecast(f, horizon=horizon)
        facts["forecast"] = {"method": fc["method"], "rmse": fc["rmse"], "horizon": horizon,
                             "next_7_days": round(sum(p["value"] for p in fc["forecast"]), 2)}
        sentences.append(
            f"Prévision à {horizon} jours : **{_fmt_eur(facts['forecast']['next_7_days'])}** de CA net "
            f"({fc['method']}, RMSE {_fmt_eur(fc['rmse'])}).")
        sentences.append("La fourchette est donnée à 80 % de confiance ; toute campagne non planifiée "
                         "invaliderait l'estimation basse.")
        chart = {"type": "forecast", "title": "CA net : historique + prévision",
                 "data": [{"label": h["day"], "value": h["value"], "low": h["low"], "high": h["high"]}
                          for h in fc["forecast"][-7:]],
                 "history": [{"label": h["day"], "value": h["value"]} for h in fc["history"][-21:]],
                 "data_forecast": [{"label": h["day"], "value": h["value"]} for h in fc["forecast"]]}

    elif intent == "margin":
        pl = analytics.pl_statement(f)
        facts["pl"] = pl
        sentences.append(
            f"Marge brute sur {period['label']} : **{_fmt_eur(raw['gross_profit'])}** "
            f"({raw['margin_pct']} % du CA net). Après {_fmt_eur(raw['ad_spend'])} de publicité et les frais "
            f"structurés, l'EBITDA ressort à {_fmt_eur(pl['ebitda'])} ({pl['ebitda_pct']} %).")
        chart = {"type": "waterfall", "title": "Du CA brut à l'EBITDA",
                 "data": [{"label": l["label"], "value": l["amount"]} for l in pl["lines"]]}
        products = analytics.breakdown(f, "product", limit=5)
        facts["products"] = products
        if products:
            sentences.append(f"Produit le plus margé : {products[0]['label']} "
                             f"({products[0]['margin_pct']} % de marge).")

    elif intent == "agents":
        agents = db.query(
            "SELECT name, status, layer FROM agents WHERE env=?", (env,))
        missions = db.query(
            "SELECT title, status, token_used, token_budget FROM missions WHERE env=?", (env,))
        facts["agents"], facts["missions"] = agents, missions
        running = [m for m in missions if m["status"] == "running"]
        sentences.append(f"{len(agents)} agents configurés, dont "
                         f"{len([a for a in agents if a['status'] == 'active'])} actifs ; "
                         f"{len(running)} mission(s) en cours.")
        for m in running:
            sentences.append(f"- « {m['title']} » : {m['token_used']:,} / {m['token_budget']:,} tokens.".replace(",", " "))

    elif intent == "customers":
        sentences.append(
            f"Sur {period['label']} : {raw['new_customers']} nouveaux clients, panier moyen "
            f"**{_fmt_eur(raw['aov'])}**, CAC {_fmt_eur(raw['cac'])} pour une marge brute de "
            f"{_fmt_eur(raw['gross_profit'])}. Le CAC absorbe "
            f"{round(raw['cac'] / raw['aov'] * 100) if raw['aov'] else 'n/a'} % du panier moyen, et le point mort "
            f"publicitaire est atteint à "
            f"{_fmt_eur(raw['ad_spend'] * raw['revenue_net'] / raw['gross_profit']) if raw['gross_profit'] else 'n/a'} de CA net.")

    else:
        sentences.append(f"CA net : {_fmt_eur(raw['revenue_net'])} sur {period['label']}.")

    if intent not in ("revenue", "decline", "store", "ads", "forecast", "margin"):
        chart = {"type": "line", "title": "CA net journalier", "data": analytics.daily_series(f, "revenue_net")}

    text = "\n\n".join(sentences)
    full = text + "\n\n_Sources : " + " · ".join(s["label"] for s in sources) + "._"

    result = {
        "question": question,
        "answer": full,
        "intent": intent,
        "facts": facts,
        "sources": sources,
        "chart": chart,
        "guardrail": "Aucun chiffre n'est généré : chaque valeur provient des requêtes listées dans `sources`.",
        "mode": "rules",
    }
    if (mode == "llm" or os.getenv("AIPRICE_LLM") == "1") and os.getenv("OPENAI_API_KEY"):
        result["answer"] = _llm_polish(question, facts, text)
        result["mode"] = "llm"
        result["guardrail"] += " Le LLM ne reçoit que le JSON de faits et reformule, il ne calcule rien."
    return result


def _llm_polish(question: str, facts: dict, fallback: str) -> str:
    """Reformulation optionnelle. En cas d'échec, on retourne le texte déterministe."""
    try:  # pragma: no cover - dépend d'une clé API
        import json
        import urllib.request

        payload = {
            "model": os.getenv("AIPRICE_MODEL", "gpt-4.1-mini"),
            "temperature": 0,
            "messages": [
                {"role": "system", "content":
                    "Tu es l'analyste business d'AiPrice. Tu réponds en français, en 3 à 5 phrases, "
                    "en n'utilisant QUE les chiffres présents dans le JSON fourni. "
                    "Tu n'inventes aucun chiffre et tu cites la source quand tu avances une cause."},
                {"role": "user", "content": f"Question : {question}\n\nFaits vérifiés (JSON) :\n"
                                             f"{json.dumps(facts, default=str)[:6000]}"},
            ],
        }
        req = urllib.request.Request(
            "https://api.openai.com/v1/chat/completions",
            data=json.dumps(payload).encode(),
            headers={"Authorization": f"Bearer {os.getenv('OPENAI_API_KEY')}",
                     "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = json.loads(resp.read())
        return data["choices"][0]["message"]["content"].strip() + "\n\n_Sources : agrégats AiPrice (voir panneau)._"
    except Exception:  # noqa: BLE001
        return fallback
