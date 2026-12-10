-- AiPrice — schéma PostgreSQL (source unique de vérité)
-- Appliqué de façon idempotente par `npm run db:migrate`.
-- Convention : chaque table métier porte `env` ('prod' | 'sim') et les tables de
-- faits portent `source` ('demo' | 'connector') afin que l'origine d'un chiffre
-- soit toujours affichable — aucune donnée de démonstration ne se fait passer
-- pour une donnée de connecteur.

CREATE TABLE IF NOT EXISTS schema_version (
  version     int PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id            text PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  role          text NOT NULL CHECK (role IN ('owner','admin','manager','analyst','operator','viewer')),
  stores        text[] NOT NULL DEFAULT '{}',
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id          text PRIMARY KEY,
  user_id     text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  env         text NOT NULL DEFAULT 'prod' CHECK (env IN ('prod','sim')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS brands (
  id          text PRIMARY KEY,
  env         text NOT NULL CHECK (env IN ('prod','sim')),
  name        text NOT NULL,
  description text
);

CREATE TABLE IF NOT EXISTS stores (
  id           text PRIMARY KEY,
  env          text NOT NULL CHECK (env IN ('prod','sim')),
  name         text NOT NULL,
  brand_id     text NOT NULL REFERENCES brands(id),
  platform     text NOT NULL,
  currency     text NOT NULL DEFAULT 'EUR',
  market       text,
  status       text NOT NULL DEFAULT 'active',
  timezone     text NOT NULL DEFAULT 'Europe/Paris'
);

CREATE TABLE IF NOT EXISTS products (
  id          text PRIMARY KEY,
  env         text NOT NULL,
  store_id    text NOT NULL REFERENCES stores(id),
  remote_id   text,
  sku         text NOT NULL,
  name        text NOT NULL,
  cost        numeric(14,2) NOT NULL DEFAULT 0,
  price       numeric(14,2) NOT NULL DEFAULT 0,
  stock       int NOT NULL DEFAULT 0,
  reorder_at  int NOT NULL DEFAULT 0,
  supplier    text,
  source      text NOT NULL DEFAULT 'demo',
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (env, store_id, sku)
);

CREATE TABLE IF NOT EXISTS customers (
  id          text PRIMARY KEY,
  env         text NOT NULL,
  remote_id   text,
  name        text NOT NULL,
  email       text,
  country     text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  source      text NOT NULL DEFAULT 'demo',
  UNIQUE (env, remote_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id           text PRIMARY KEY,
  env          text NOT NULL,
  store_id     text NOT NULL REFERENCES stores(id),
  customer_id  text,
  remote_id    text,
  created_at   timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'paid',
  channel      text NOT NULL DEFAULT 'Direct',
  currency     text NOT NULL DEFAULT 'EUR',
  fx_to_usd    numeric(14,6) NOT NULL DEFAULT 1,
  gross        numeric(14,2) NOT NULL DEFAULT 0,
  discount     numeric(14,2) NOT NULL DEFAULT 0,
  refunds      numeric(14,2) NOT NULL DEFAULT 0,
  shipping     numeric(14,2) NOT NULL DEFAULT 0,
  tax          numeric(14,2) NOT NULL DEFAULT 0,
  cogs         numeric(14,2) NOT NULL DEFAULT 0,
  source       text NOT NULL DEFAULT 'demo',
  synced_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (env, store_id, remote_id)
);

CREATE TABLE IF NOT EXISTS order_items (
  id         bigserial PRIMARY KEY,
  order_id   text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id text REFERENCES products(id),
  sku        text,
  qty        int NOT NULL DEFAULT 1,
  unit_price numeric(14,2) NOT NULL DEFAULT 0,
  unit_cost  numeric(14,2) NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ad_accounts (
  id             text PRIMARY KEY,
  env            text NOT NULL,
  store_id       text REFERENCES stores(id),
  platform       text NOT NULL CHECK (platform IN ('meta','tiktok','google')),
  remote_id      text NOT NULL,
  name           text NOT NULL,
  currency       text NOT NULL DEFAULT 'EUR'
);

CREATE TABLE IF NOT EXISTS ad_campaigns (
  id           text PRIMARY KEY,
  env          text NOT NULL,
  ad_account_id text NOT NULL REFERENCES ad_accounts(id) ON DELETE CASCADE,
  remote_id    text NOT NULL,
  name         text NOT NULL,
  objective    text,
  daily_budget numeric(14,2) NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'active',
  started_on   date,
  ended_on     date,
  UNIQUE (ad_account_id, remote_id)
);

CREATE TABLE IF NOT EXISTS ad_metrics (
  id           bigserial PRIMARY KEY,
  env          text NOT NULL,
  campaign_id  text NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  day          date NOT NULL,
  impressions  bigint NOT NULL DEFAULT 0,
  clicks       bigint NOT NULL DEFAULT 0,
  conversions  int NOT NULL DEFAULT 0,
  spend        numeric(14,2) NOT NULL DEFAULT 0,
  revenue      numeric(14,2) NOT NULL DEFAULT 0,
  source       text NOT NULL DEFAULT 'demo',
  UNIQUE (campaign_id, day, source)
);

CREATE TABLE IF NOT EXISTS integrations (
  id              text PRIMARY KEY,
  env             text NOT NULL,
  kind            text NOT NULL,              -- shopify | woocommerce | meta | tiktok | google | slack | smtp
  name            text NOT NULL,
  store_id        text REFERENCES stores(id),
  status          text NOT NULL DEFAULT 'not_configured',  -- ok | degraded | error | disconnected | not_configured
  credentials_enc text,                        -- AES-256-GCM, jamais renvoyé au client
  config          jsonb NOT NULL DEFAULT '{}',
  cursor          jsonb NOT NULL DEFAULT '{}', -- état de synchronisation incrémentale
  last_sync_at    timestamptz,
  last_error      text,
  error_count     int NOT NULL DEFAULT 0,
  token_expires_at timestamptz,
  sync_enabled    boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS integration_logs (
  id             bigserial PRIMARY KEY,
  integration_id text NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  at             timestamptz NOT NULL DEFAULT now(),
  level          text NOT NULL,               -- info | warn | error
  action         text NOT NULL,               -- sync | test | webhook | refresh
  ok             boolean NOT NULL,
  latency_ms     int,
  records        int,
  message        text
);

CREATE TABLE IF NOT EXISTS agents (
  id            text PRIMARY KEY,
  env           text NOT NULL,
  name          text NOT NULL,
  role          text NOT NULL,
  layer         text NOT NULL DEFAULT 'v1',
  system_prompt text NOT NULL,
  model         text NOT NULL DEFAULT 'gpt-4.1-mini',
  tools         text[] NOT NULL DEFAULT '{}',
  status        text NOT NULL DEFAULT 'paused',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id         text PRIMARY KEY,
  agent_id   text NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  mission_id text,
  started_at timestamptz NOT NULL DEFAULT now(),
  status     text NOT NULL,
  latency_ms int NOT NULL DEFAULT 0,
  tokens     int NOT NULL DEFAULT 0,
  cost_usd   numeric(10,4) NOT NULL DEFAULT 0,
  summary    text
);

CREATE TABLE IF NOT EXISTS missions (
  id           text PRIMARY KEY,
  env          text NOT NULL,
  title        text NOT NULL,
  objective    text NOT NULL,
  agent_ids    text[] NOT NULL DEFAULT '{}',
  priority     text NOT NULL DEFAULT 'medium',
  due_at       timestamptz,
  token_budget int NOT NULL DEFAULT 60000,
  token_used   int NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'draft',
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mission_events (
  id         bigserial PRIMARY KEY,
  mission_id text NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  at         timestamptz NOT NULL DEFAULT now(),
  kind       text NOT NULL,
  message    text NOT NULL,
  actor      text
);

CREATE TABLE IF NOT EXISTS approvals (
  id             text PRIMARY KEY,
  env            text NOT NULL,
  action         text NOT NULL,
  params         jsonb NOT NULL DEFAULT '{}',
  justification  text NOT NULL,
  expected_impact text,
  risk           text NOT NULL DEFAULT 'medium',
  requested_by   text NOT NULL,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  status         text NOT NULL DEFAULT 'pending',
  decided_by     text,
  decided_at     timestamptz,
  decision_note  text
);

CREATE TABLE IF NOT EXISTS alerts (
  id         text PRIMARY KEY,
  env        text NOT NULL,
  kind       text NOT NULL,
  severity   text NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read       boolean NOT NULL DEFAULT false,
  link       text
);

CREATE TABLE IF NOT EXISTS audit_log (
  id     bigserial PRIMARY KEY,
  at     timestamptz NOT NULL DEFAULT now(),
  env    text NOT NULL,
  actor  text NOT NULL,
  action text NOT NULL,
  target text,
  detail text
);

CREATE TABLE IF NOT EXISTS tasks (
  id         text PRIMARY KEY,
  env        text NOT NULL,
  title      text NOT NULL,
  status     text NOT NULL DEFAULT 'todo',
  assignee   text,
  priority   text NOT NULL DEFAULT 'normal',
  due_at     date,
  created_by text NOT NULL
);


CREATE TABLE IF NOT EXISTS workflows (
  id          text PRIMARY KEY,
  env         text NOT NULL,
  name        text NOT NULL,
  description text,
  trigger     jsonb NOT NULL DEFAULT '{}',
  nodes       jsonb NOT NULL DEFAULT '[]',
  edges       jsonb NOT NULL DEFAULT '[]',
  status      text NOT NULL DEFAULT 'draft',
  last_run_at timestamptz
);

CREATE TABLE IF NOT EXISTS workflow_runs (
  id          text PRIMARY KEY,
  workflow_id text NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  env         text NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status      text NOT NULL,
  log         jsonb NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS tickets (
  id          text PRIMARY KEY,
  env         text NOT NULL,
  customer_id text,
  subject     text NOT NULL,
  body        text NOT NULL,
  priority    text NOT NULL DEFAULT 'normal',
  status      text NOT NULL DEFAULT 'open',
  ai_reply    text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id             bigserial PRIMARY KEY,
  env            text NOT NULL,
  provider       text NOT NULL,
  topic          text,
  external_id    text,
  signature_ok   boolean NOT NULL,
  processed      boolean NOT NULL DEFAULT false,
  at             timestamptz NOT NULL DEFAULT now(),
  detail         text
);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_wf ON workflow_runs (workflow_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_events_at ON webhook_events (provider, at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_env_date ON orders (env, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_store ON orders (store_id);
CREATE INDEX IF NOT EXISTS idx_ad_metrics_env_day ON ad_metrics (env, day DESC);
CREATE INDEX IF NOT EXISTS idx_integration_logs_int ON integration_logs (integration_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_env ON audit_log (env, at DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);

-- ---------------------------------------------------------------------------
-- Espace de travail : paramètres de VOTRE entreprise et KPI du cockpit.
-- Un enregistrement par environnement ; aucune donnée métier ici, seulement
-- des paramètres saisis par l'utilisateur (coûts fixes, objectifs, trésorerie).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workspace (
  env                 text PRIMARY KEY CHECK (env IN ('prod','sim')),
  name                text NOT NULL DEFAULT 'Mon entreprise',
  currency            text NOT NULL DEFAULT 'EUR',
  monthly_fixed_costs numeric(14,2) NOT NULL DEFAULT 0,
  target_margin_pct   numeric(6,2) NOT NULL DEFAULT 30,
  target_roas         numeric(8,2) NOT NULL DEFAULT 3,
  cash_balance        numeric(14,2) NOT NULL DEFAULT 0,
  updated_by          text,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- KPI affichés, dans l'ordre choisi. `target` = objectif optionnel de la tuile.
CREATE TABLE IF NOT EXISTS kpi_prefs (
  env      text NOT NULL,
  key      text NOT NULL,
  position int NOT NULL,
  target   numeric(14,2),
  PRIMARY KEY (env, key)
);

-- Journal des imports de données réelles (CSV) — traçabilité obligatoire.
CREATE TABLE IF NOT EXISTS imports (
  id          text PRIMARY KEY,
  env         text NOT NULL,
  store_id    text NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  file_name   text,
  rows        int NOT NULL DEFAULT 0,
  orders      int NOT NULL DEFAULT 0,
  inserted    int NOT NULL DEFAULT 0,
  updated     int NOT NULL DEFAULT 0,
  skipped     int NOT NULL DEFAULT 0,
  issues      jsonb NOT NULL DEFAULT '[]',
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_imports_env ON imports (env, created_at DESC);
