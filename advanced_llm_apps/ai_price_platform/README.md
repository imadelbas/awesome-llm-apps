# AiPrice — Plateforme unifiée V1 + V2

Prototype exécutable de la convergence **V1 (exécution d'agents IA)** et **V2 (Business
Intelligence & gestion)** décrite dans le cahier des charges AiPrice : une seule interface
sombre, une seule base de données, un seul système d'authentification/RBAC, une couche
API unifiée, et une séparation stricte entre données réelles et données simulées.

> Ce dossier est un **prototype de démonstration**, pas la plateforme de production : les
> données sont générées localement (voir « Données simulées »), et les actions sortantes
> (envoi d'e-mail, appels réels aux API publicitaires, génération PDF) sont représentées
> par leur contrat d'API et leur journal d'exécution.

- **Code** : Python + FastAPI (moteur analytique, RBAC, workflows) et une SPA sans dépendance
  (HTML/CSS/JS + graphiques SVG) pour l'interface.
- **Base** : SQLite (source unique de vérité) — le schéma est portable tel quel vers PostgreSQL.
- **Tests** : 32 tests déterministes, hors ligne, sans clé API.

## Démarrage rapide

```bash
cd advanced_llm_apps/ai_price_platform
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

python -m server            # http://localhost:8000  (crée et remplit la base au 1er lancement)
python -m server --reseed   # régénère un jeu de données propre
pytest -q                   # 32 tests : exactitude KPI, isolation sim/prod, RBAC, kill switch
```

L'interface est servie sur `/`, la documentation OpenAPI interactive sur `/docs`.
L'analyste IA fonctionne **hors ligne** ; pour activer la reformulation par LLM, copiez
`.env.example` vers `.env`, renseignez `OPENAI_API_KEY` et `AIPRICE_LLM=1`.

## Ce qui est implémenté

| Volet du cahier des charges | Dans ce prototype |
|---|---|
| Tableau de bord exécutif personnalisable | 8 KPI comparés à la période précédente, sélecteur de métrique, comparaison de séries, filtres globaux (période, magasin, marque, canal, plateforme) |
| Analytique des revenus | Breakdown magasin / marque / canal / produit, drill-down par dimension, Pareto produit, anomalies (±2σ), prévision 14 j (régression + saisonnalité, IC 80 %) |
| Magasins & marques (MDM) | Fiche par magasin (CA, marge, part, stocks en alerte, état des connecteurs), édition, activation/désactivation |
| Centre financier | P&L complet (brut → net → marge brute → EBITDA), waterfall, point mort, cash-flow mensuel, budget pub vs réel |
| Publicité avancée | Harmonisation multi-plateformes (Meta / TikTok / Google), CTR/CPC/CPM/CPA/ROAS, scoring des campagnes, recommandations, état des connecteurs |
| Business Intelligence | Insights générés (tendance, mix, anomalie, prévision, Pareto, segmentation), constructeur de rapport ad-hoc (dimension × métrique × période) |
| Analyste IA business | Q&A en langage naturel, intention détectée, chiffres issus uniquement de requêtes listées, causes racines + actions recommandées, garde-fou anti-hallucination |
| Gestion des agents IA | Registre (rôle, couche V1/V2, outils, modèle), taux de succès, latence, coût tokens, exécution, pause, création |
| Mission Control | Création en langage naturel, priorité/budget tokens, états (brouillon, attente d'approbation, en cours, pause, annulé), journal d'événements, pause/reprise/retry/cancel |
| Automatisation | Workflow builder visuel (nœuds trigger / condition / agent / approval / action / notify), exécution réelle et mode simulation, journal par étape |
| Opérations | Produits & stocks (seuils, rentabilité), commandes, clients (segments, CLV), support (réponse IA proposée), Kanban projets/tâches |
| Intégrations & santé système | Statut, latence, taux d'erreur, dernière synchro, expiration des tokens, test de connexion — un connecteur en erreur n'affiche **jamais** de données extrapolées |
| Reporting | Catalogue de rapports (PDF/XLSX/CSV), envois programmés, aperçu de synthèse IA |
| Notifications & approbations | Centre d'alertes, demandes d'approbation (action, paramètres, justification, impact, risque), approbation / refus motivé / demande de modifications, non-rejouable |
| Équipe & gouvernance | 6 rôles, matrice de permissions, contrôle **serveur** (403 + journal d'audit), journal d'audit de toutes les actions sensibles |
| Architecture des données | Schéma unique et documenté, formules KPI canoniques partagées, `env` sur chaque ligne métier, horodatage UTC, devise pivot |
| Mode simulation & kill switch | Bascule production/simulation par en-tête, base strictement filtrée ; kill switch vérifié côté backend (HTTP 423) sur agents, missions et workflows |

## Architecture

```
advanced_llm_apps/ai_price_platform/
├── server/
│   ├── db.py          # schéma SQLite (portable PostgreSQL) + helpers
│   ├── seed.py        # générateur déterministe : jeux prod et sim séparés
│   ├── analytics.py   # moteur analytique : KPI, breakdowns, prévision, anomalies, P&L
│   ├── analyst.py     # Business Analyst IA (intentions → requêtes → réponse sourcée)
│   ├── app.py         # API FastAPI, RBAC, workflows, approbations, audit
│   └── static/        # SPA (index.html, styles.css, app.js) + charts SVG
├── tests/test_platform.py
├── requirements.txt
└── .env.example
```

### Décisions structurantes

1. **Une seule source de vérité pour les KPI.** Les formules (`NET_REVENUE`,
   `GROSS_PROFIT`) et les filtres sont définis une fois dans `analytics.py`. Dashboard,
   rapport, assistant IA et exports passent par ces mêmes fonctions : un chiffre ne peut pas
   diverger entre deux écrans. C'est directement testé (`test_kpis_identical_across_modules`).
2. **Séparation sim / prod par la donnée, pas par l'écran.** Chaque table métier porte une
   colonne `env`, et toute requête est filtrée par `Filters.where()`. Aucune requête
   analytique ne peut agréger les deux jeux (`test_sim_and_prod_never_mix`).
3. **Garde-fou anti-hallucination structurel.** L'analyste IA commence par planifier des
   requêtes déterministes, puis rédige la réponse à partir des seuls résultats obtenus, en
   attachant chaque réponse à sa liste de `sources`. En mode LLM, le modèle ne reçoit qu'un
   JSON de faits et ne peut ni calculer ni inventer de chiffre.
4. **Gouvernance côté serveur.** Le RBAC n'est pas un masquage d'interface : chaque route
   sensible appelle `require(module)` et journalise les refus. Le kill switch est testé au
   démarrage de toute exécution (423 si actif).
5. **Pas de données fictives déguisées en données réelles.** Si un connecteur est en erreur,
   ses métriques sont marquées indisponibles, une alerte critique est émise, et aucune valeur
   n'est extrapolée (voir le connecteur Google Ads dans le jeu de données, volontairement en
   échec depuis 18 jours).

## Données simulées

`seed.py` génère deux univers **disjoints** avec une graine fixe (résultat reproductible) :

| | `prod` | `sim` |
|---|---|---|
| Marques / magasins | 3 marques, 4 boutiques (FR, US, EU) | 1 marque, 1 boutique de démonstration |
| Commandes | ~120 jours, saisonnalité, remises, retours | volumes réduits, 25 clients |
| Publicité | Meta + TikTok + Google (Google en panne volontaire) | 2 campagnes de test |
| Incidents | rupture de stock, intégration OAuth expirée, agent en échec | alertes non critiques |

Le mode Simulation de la V1 est donc représenté fidèlement : mêmes écrans, données
explicitement différentes, bandeau d'environnement visible en permanence.

## API (extraits)

Toutes les routes acceptent `X-AiPrice-Env: prod|sim` et les filtres
`period`, `start`, `end`, `stores`, `brands`, `channels`, `platforms`.

```
GET  /api/meta                     contexte, permissions, utilisateur courant
GET  /api/kpis                     KPI comparés (période vs période précédente)
GET  /api/dashboard                KPI + séries + breakdowns + alertes
GET  /api/analytics/{dim}          dim ∈ store|brand|channel|product (+ pareto, forecast)
GET  /api/finance/pl               P&L, cash-flow, budget pub
GET  /api/ads                      plateformes, campagnes, recommandations
GET  /api/bi/insights              insights automatiques sourcés
GET  /api/bi/query?dim=&metric=    rapport ad-hoc
POST /api/analyst/ask              question en langage naturel → réponse sourcée
POST /api/kill-switch              {on, reason, confirm:"ARRÊTER"}
POST /api/agents/{id}/run          exécution (423 si kill switch)
POST /api/missions                 création (approbation auto si high / >100k tokens)
POST /api/missions/{id}/{action}   start|pause|resume|cancel|retry
POST /api/workflows/{id}/run       {simulate: true|false}
GET  /api/integrations             santé des connecteurs
POST /api/integrations/{id}/test   test de connexion
GET  /api/approvals                demandes + statuts
POST /api/approvals/{id}/decide    approve|reject|changes (refus motivé obligatoire)
GET  /api/audit                    journal d'audit
```

## Rappels d'implémentation et limites assumées

- **Écritures** : la démo utilise SQLite en mode WAL ; pour la production, PostgreSQL avec
  migrations versionnées (Alembic) et schémas séparés par environnement.
- **Temps réel** : le prototype fonctionne par polling ; la cible spécifiée (WebSocket/SSE)
  s'y substitue sans changer le modèle d'événements (`mission_events`, `workflow_runs`).
- **Frontières réseau** : aucun appel sortant n'est effectué hors du mode LLM facultatif.
- **Éditeur de workflow** : le canvas est en lecture seule dans cette démo ; l'édition
  glisser-déposer et la persistance des nœuds sont spécifiées mais hors périmètre du prototype.
