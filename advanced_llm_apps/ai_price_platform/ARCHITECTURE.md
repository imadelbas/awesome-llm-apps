# Audit & architecture cible — AiPrice (V1 + V2)

Note de travail qui accompagne le prototype exécutable de ce dossier. Elle reprend le
rapport fourni, en distinguant ce qui est **vérifiable** de ce qui relève de **l'hypothèse**,
et documente les décisions d'architecture réellement implémentées ici.

---

## 1. Audit de l'existant : ce que l'on peut et ne peut pas affirmer

Le rapport d'origine le reconnaît lui-même : sans accès au code, aux API ni à la base de
production, l'audit est théorique. Trois conséquences pratiques en découlent.

1. **Le périmètre fonctionnel de V1 est décrit, pas mesuré.** Executive Dashboard, monitoring
   des agents, mode Simulation, kill switch, système d'approbation et barre de commande sont
   annoncés comme fonctionnels ; rien n'indique leur taux de complétion réel, la qualité de
   leurs données, ni la dette technique associée.
2. **La frontière mock / réel n'est pas documentée.** C'est le risque le plus immédiat : un
   dashboard qui mélange des données fictives et réelles est pire qu'un dashboard absent.
   La première action de tout audit sérieux est d'étiqueter chaque source de données comme
   réelle, simulée ou indisponible.
3. **Le modèle de données n'est pas exposé.** Les 19 volets de V2 supposent tous un schéma
   commun (ventes, publicité, coûts, agents, missions, workflows). Sans ce schéma formalisé,
   chaque module réimplémente ses agrégations — et les chiffres divergent.

**Points à vérifier en priorité lors de l'accès au code** (par ordre de risque) :
les écritures financières et publicitaires (irréversibles), l'authentification et les
sessions, la séparation des environnements (dev / simulation / production), les tâches
planifiées et workers, puis les connecteurs externes (tokens, renouvellement, quotas).

## 2. Ce que le rapport fourni sous-estime

| Sujet | Constat | Recommandation |
|---|---|---|
| **Coût de la BI libre** | « Créer ou intégrer un moteur BI (Metabase, Superset, maison) » engage plusieurs mois si l'on veut segmentations, cohortes et attribution. | Commencer par un constructeur de rapports paramétré (dimension × métrique × filtre), puis n'ouvrir la BI libre qu'une fois le schéma stable. C'est la voie retenue ici (`/api/bi/query`). |
| **Attribution publicitaire** | Le rapport traite ROAS et CAC comme des données brutes. En réalité ce sont des **choix de modélisation** (fenêtre d'attribution, post-clic/post-view, déduplication). | Documenter la règle d'attribution dans la définition de chaque KPI, et l'afficher dans l'interface. Sinon deux équipes obtiendront deux ROAS pour la même campagne. |
| **Hallucinations** | « Contraindre le LLM à n'utiliser que la base autorisée » est une intention, pas un mécanisme. | Séparer **planification** (déterministe : intentions → requêtes), **exécution** (SQL), **rédaction** (LLM à qui l'on ne donne que les résultats). Chaque phrase chiffrée est rattachée à une source affichée. |
| **Convergence V1/V2** | Le rapport propose deux options (fusion ou double-run synchronisé) sans critère de décision. | Critère simple : si V1 n'a pas de contrat d'API stable, un double-run synchronisé coûte plus cher qu'une reprise progressive des écrans sur le nouveau socle. Ici, V1 et V2 partagent la même base et le même RBAC dès le départ. |
| **Kill switch** | Décrit comme un drapeau global. | Un drapeau n'est utile que s'il est vérifié **au démarrage de chaque exécution**, côté serveur, et journalisé. C'est implémenté et testé (HTTP 423). |
| **Approbations** | « Un workflow possible : accepter, rejeter… ». | Ajouter les deux règles qui évitent les incidents : refus **motivé obligatoire**, et **non-rejouabilité** d'une décision (un double-clic ne doit pas valider deux fois). |
| **Coûts IA** | Traités comme une statistique d'affichage. | En faire une **unité de budget** : token budget par mission, refus d'exécution au-delà, coût par agent dans le registre. Sinon les missions agentiques deviennent incontrôlables financièrement. |

## 3. Architecture réellement implémentée dans ce prototype

```
                       ┌──────────────────────────── SPA sombre (app.js) ───────────────────────────┐
                       │ Dashboard · Analytique · Finance · Ads · BI · Stores · Ops · Intégrations  │
                       │ Reporting · Agents · Missions · Workflows · Approbations · Équipe · Audit  │
                       └───────────────────────────────┬───────────────────────────────────────────┘
                                                       │  fetch + X-AiPrice-Env + filtres globaux
                       ┌───────────────────────────────▼───────────────────────────────────────────┐
                       │  API FastAPI (server/app.py)                                              │
                       │  RBAC serveur ─ kill switch ─ audit ─ approbations ─ workflows ─ exports  │
                       └───────┬───────────────────────────┬───────────────────────────────────────┘
                               │                           │
             ┌─────────────────▼──────────┐   ┌────────────▼─────────────────────────────────┐
             │ analytics.py               │   │ analyst.py                                   │
             │ formules KPI canoniques    │   │ intentions → requêtes → réponse sourcée      │
             │ breakdowns · prévision     │   │ (LLM facultatif, jamais décisionnaire)       │
             │ anomalies · P&L            │   └────────────┬─────────────────────────────────┘
             └─────────────────┬──────────┘                │
                               └──────────┬────────────────┘
                                          ▼
                    ┌──────────────────────────────────────────────┐
                    │ db.py — source unique de vérité              │
                    │ env ∈ {prod, sim} sur chaque ligne métier    │
                    └──────────────────────────────────────────────┘
```

### Modèle de données (tables implémentées)

`brands`, `stores`, `products`, `customers`, `orders`, `order_items`,
`ad_campaigns`, `ad_metrics`, `integrations`, `agents`, `agent_runs`, `missions`,
`mission_events`, `workflows`, `workflow_runs`, `alerts`, `approval_requests`, `users`,
`audit_log`, `tickets`, `tasks`, `app_state`.

Trois choix de modélisation qui comptent :

- **`env` sur chaque ligne métier** plutôt qu'un schéma par environnement : cela rend
  l'isolation testable par une simple assertion, et permet une migration vers des schémas
  PostgreSQL séparés sans réécrire les requêtes (le filtre reste le même).
- **Une table de faits publicitaire normalisée** (`ad_metrics`) avec les plateformes comme
  dimension, pour éviter trois schémas parallèles (Meta / TikTok / Google) à réconcilier.
- **`order_items` conserve `unit_cost`** au moment de la vente : sans cela, toute
  modification ultérieure du prix d'achat réécrirait l'historique de marge.

### KPI canoniques

| KPI | Définition retenue |
|---|---|
| CA net | `gross - discount - refunds` |
| Marge brute | `CA net - cogs` (coût figé dans `order_items`) |
| Marge % | `marge brute / CA net` |
| ROAS mélangé | `SUM(ad_metrics.revenue) / SUM(ad_metrics.spend)` |
| MER | `CA net / spend` (indépendant de l'attribution) |
| CAC | `spend / nouveaux clients` (1re commande sur la période) |
| Break-even pub | `spend × CA net / marge brute` |

Un KPI personnalisé, un rapport et une réponse de l'assistant passent tous par ces
définitions : c'est ce qui rend comparable le même chiffre d'un écran à l'autre.

## 4. Ordre de migration recommandé (ajusté)

Le rapport propose 6 phases ; l'ordre des briques analytiques mérite deux ajustements.

1. **Fondations** — schéma unifié, `env`, RBAC serveur, audit, kill switch vérifié côté
   serveur. *Critère de sortie* : une requête sans permission échoue en 403 et laisse une
   trace d'audit.
2. **Vérité des données** — ingestion commandes + publicité, réconciliation des totaux avec
   la source. *Critère* : CA du dashboard = somme des commandes en base, à l'euro.
3. **Restitution** — dashboard exécutif, analytique par dimension, P&L. *Critère* : un même
   KPI affiché dans deux modules est identique.
4. **Exécution IA** — registre d'agents, missions, budgets tokens. *Critère* : aucune
   exécution ne dépasse son budget, et le kill switch bloque tout en une requête.
5. **Automatisation** — workflows, approbations, notifications. *Critère* : un workflow réel
   s'arrête sur une étape d'approbation et reprend après décision.
6. **Industrialisation** — tests de charge, pentest, séparation définitive des environnements,
   CI/CD et rollback.

**Différence avec le rapport** : la BI libre (volet 6) est délibérément placée **après** la
stabilisation du schéma, et l'assistant IA (volet 7) avant l'automatisation — un assistant
qui répond correctement est un outil de recette pour valider la couche de données.

## 5. Risques résiduels et garde-fous

| Risque | Garde-fou implémenté | Limite connue |
|---|---|---|
| Divergence des chiffres | formules canoniques + tests d'égalité inter-modules | dépend de la qualité de l'ingestion amont |
| Fuite sim → prod | colonne `env` + filtre systématique + test d'isolation | à doubler d'un cloisonnement réseau en production |
| Hallucination de l'assistant | plan déterministe + sources attachées + JSON de faits en mode LLM | une question hors périmètre renvoie une réponse partielle plutôt qu'inventée |
| Dérive de coûts IA | budget tokens par mission, coût par agent | pas de plafond global de facturation dans la démo |
| Action irréversible | approbations + refus motivé + non-rejouabilité | pas de double validation multi-niveaux |
| Connecteur en panne | statut explicite, métriques marquées indisponibles, alerte critique | pas de circuit breaker ni de retry automatique |

## 6. Ce que ce prototype ne fait pas (volontairement)

- Pas d'appel réel aux API Shopify/Meta/TikTok/Google : les contrats et les états sont
  modélisés, pas les connecteurs.
- Pas de génération PDF/XLSX réelle : le chemin de génération et la programmation sont
  exposés, le rendu binaire reste à brancher.
- Pas d'édition glisser-déposer des workflows : le modèle de nœuds/arêtes est persisté et
  exécuté, l'éditeur visuel reste à construire.
- Pas de temps réel poussé (WebSocket) : le polling suffit pour la démonstration, le modèle
  d'événements est prêt.
