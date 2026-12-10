# AiPrice — Cockpit BI & exécution par agents IA (Next.js + PostgreSQL)

Réimplémentation complète du prototype AiPrice sur **Next.js 16 (App Router) + PostgreSQL**,
avec de **vrais connecteurs** vers les plateformes commerciales. Le prototype Python présent
dans `../ai_price_platform/` reste la référence fonctionnelle ; cette version en reprend
l'identité visuelle sombre, les 15 modules du cockpit et le modèle de données, mais remplace
toutes les données simulées par des appels HTTP réels et des synchronisations incrémentales.

## Mon cockpit (usage réel en entreprise)

Au-delà du tableau de bord de démonstration, l'entrée **★ Mon cockpit** est faite pour
piloter votre entreprise avec vos chiffres :

- **Vos paramètres** — nom de l'entreprise, coûts fixes mensuels, trésorerie disponible,
  objectifs de marge et de ROAS (enregistrés en base, journalisés dans l'audit).
- **Vos KPI** — choisissez jusqu'à 6 indicateurs parmi 14, dans l'ordre voulu, avec un
  objectif chiffré par indicateur ; l'écart à l'objectif est affiché en pourcentage.
- **Santé financière** — marge de contribution (marge brute − publicité), seuil de
  rentabilité sur la période, CA/jour nécessaire, résultat opérationnel et runway
  (trésorerie ÷ brûlage mensuel). Sans coûts fixes ni trésorerie renseignés, ces
  indicateurs restent « à compléter » — ils ne sont jamais estimés.
- **Traçabilité de l'origine** — le bloc « D'où viennent vos chiffres » sépare les
  données réelles des données de démonstration, avec le périmètre affiché sous les KPI.
- **Import de vos données** — page **Import de données** : CSV de commandes ou de
  catalogue (Shopify, WooCommerce, Stripe, Excel). L'analyse est obligatoire avant
  l'écriture : colonnes reconnues, aperçu des lignes interprétées, lignes rejetées avec
  leur motif. Les commandes importées sont marquées « réelles » et ne modifient jamais
  la démo ; réimporter un fichier met à jour sans dupliquer.

Colonnes minimales pour les commandes : `Numéro de commande`, `Date`, `Total encaissé`
(les en-têtes anglais sont acceptés). Ajoutez `Coût unitaire` pour obtenir des marges
réelles ; sans lui, la marge vaut 0 € et le cockpit l'indique.

## Ce qui est réellement implémenté

| Domaine | Détail |
| --- | --- |
| **Base de données** | PostgreSQL via `pg` (`DATABASE_URL`) ; à défaut, PGlite embarqué (WASM) pour un démarrage sans serveur. Schéma unique `lib/schema.sql` (métriques, commandes, produits, publicité, intégrations, agents, missions, workflows, approbations, audit, réglages). |
| **Connecteurs** | Shopify Admin API `2025-10` (commandes paginées par `Link`, mise à jour de variantes), Meta Marketing API `v23.0` (campagnes, insights journaliers), TikTok Business `v1.3` (campagnes, rapports), Google Ads `v20` (GAQL `searchStream`, OAuth2 `refresh_token` avec cache), Slack (notifications d'alerte). |
| **Sécurité des accès** | Identifiants chiffrés en AES-256-GCM (`lib/crypto.ts`), clé à `.data/secret.key` ou `AIPRICE_SECRET_KEY`. Les secrets ne sont **jamais** écrits dans `integrations.config` ni renvoyés par l'API (empreinte `hint` seulement). |
| **Synchronisation** | Curseur incrémental par intégration, `integration_logs` par tentative, remontée d'erreur réelle (`HTTP 401`, `invalid_grant`, quota…), alerte créée en base, statut `ok` / `error` / `not_configured`. |
| **Webhooks** | `app/api/webhooks/{shopify,meta,tiktok,google}` avec vérification de signature HMAC (Shopify `X-Shopify-Hmac-Sha256`, Meta `X-Hub-Signature-256`) et rejet 401. |
| **Webhooks sortants** | Journal d'audit immuable + notifications Slack sur incident de connecteur. |
| **RBAC** | 4 rôles (`owner`, `analyst`, `operator`, `viewer`) × permissions par module, vérifiées côté serveur (`lib/auth.ts`, `proxy.ts`). |
| **Kill switch** | Interrupteur global persisté ; toute exécution d'agent ou de workflow renvoie **HTTP 423** tant qu'il est actif (`app/api/kill-switch`). |
| **Approbations** | Actions sensibles (changement de budget, publication, suppression) mises en attente ; une approbation ne peut être rejouée (consommation atomique, testé). |
| **Simulation** | L'environnement `sim` est un espace de données totalement séparé (`env` sur chaque table). Aucune agrégation ne mélange `prod` et `sim`. |
| **Espace de travail** | Paramètres d'entreprise (coûts fixes, trésorerie, objectifs), KPI sélectionnés et objectifs par KPI, calculs de seuil de rentabilité / runway, journal des imports CSV. |
| **Analyste IA** | Réponses construites **uniquement** à partir de requêtes SQL sur les métriques réelles ; chaque réponse cite ses sources et refuse d'inventer un chiffre (`lib/analyst.ts`). |

## Démarrage

```bash
npm install
cp .env.example .env          # optionnel : DATABASE_URL, AIPRICE_SECRET_KEY
npm run db:migrate            # applique le schéma
npm run db:seed               # jeu de démonstration (sim + prod), ~15 s
npm run dev                   # http://localhost:3000
```

Comptes de démonstration (mot de passe `aiprice`) :
`yasmine@aiprice.io` (owner) · `karim@aiprice.io` (analyst) · `lucie@aiprice.io` (operator) ·
`board@aiprice.io` (viewer).

Production : `npm run build && npm start`.

### Connecter une plateforme réelle

1. Menu **Intégrations** → *Configurer* sur Shopify, Meta, TikTok ou Google Ads.
2. Saisir les identifiants (token Admin, `act_…` + token, `advertiser_id` + token, ou
   `client_id` / `client_secret` / `refresh_token` / `customer_id`).
3. **Tester** appelle l'API réelle et affiche le message d'erreur du fournisseur tel quel.
4. **Synchroniser** exécute une synchro incrémentale ; le curseur, la latence et les volumes
   sont affichés, l'échec est visible (statut rouge) et ne génère **aucune** donnée extrapolée.

Variables d'environnement utiles (`lib/env.ts`) : `SHOPIFY_WEBHOOK_SECRET`,
`META_WEBHOOK_SECRET`, `SLACK_WEBHOOK_URL`, `AIPRICE_ALLOWED_ORIGIN`.

## Tests

```bash
npm test          # vitest : 55 tests (connecteurs, synchronisation, analytique, sécurité)
npm run typecheck # tsc --noEmit
```

Les tests utilisent PGlite dans `.data/test` et un `fetch` simulé : aucune requête réseau réelle,
aucun secret réel.

## Structure

```
app/            App Router : login, cockpit (15 modules), API REST, webhooks
components/     Shell, graphiques SVG, composants clients
lib/            db, schéma SQL, crypto, auth, audit, analytique, prévisions, analyste, sync, seed
lib/connectors/ Connecteurs Shopify / Meta / TikTok / Google Ads / Slack
scripts/        migrate.ts, seed.ts (tsx)
tests/          connectors, sync, analytics
```

## Limites assumées

- PGlite est mono-processus : pour plusieurs instances, renseigner `DATABASE_URL` (PostgreSQL).
- Les notifications sont limitées à Slack par webhook entrant (pas d'e-mail sortant).
- Les connecteurs couvrent commandes, produits et dépenses publicitaires ; la gestion des
  retours/remboursements n'est pas encore synchronisée.
