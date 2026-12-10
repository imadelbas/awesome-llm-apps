/**
 * Générateur de données de démonstration (graine fixe → reproductible).
 *
 * Toutes les lignes créées ici portent `source = 'demo'` : elles sont
 * visuellement et requêtablement distinctes des données de connecteur
 * (`source = 'connector'`). L'interface indique l'origine de chaque agrégat.
 */
import { getDb } from './db';
import { hashPassword } from './auth';

const rand = (() => {
  let s = 20261210;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
})();
const pick = <T>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];
const int = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;

const TODAY = new Date(Date.UTC(2026, 11, 10));
const DAYS = 120;
const iso = (d: Date) => d.toISOString();
const dayIso = (d: Date) => d.toISOString().slice(0, 10);

const BRANDS = {
  prod: [
    ['br_oak', 'Oak & Linen', 'Prêt-à-porter minimaliste, coton bio'],
    ['br_nova', 'Nova Athletics', 'Équipement sportif premium'],
    ['br_lum', 'Lumière Skincare', 'Soins visage clean beauty'],
  ],
  sim: [['br_test', 'Demo Brand', 'Marque fictive utilisée en mode simulation']],
} as const;

const STORES = {
  prod: [
    ['st_oak_fr', 'Oak & Linen FR', 'br_oak', 'shopify', 'EUR', 'France'],
    ['st_oak_us', 'Oak & Linen US', 'br_oak', 'shopify', 'USD', 'États-Unis'],
    ['st_nova_eu', 'Nova Athletics EU', 'br_nova', 'woocommerce', 'EUR', 'UE'],
    ['st_lum_fr', 'Lumière Skincare FR', 'br_lum', 'shopify', 'EUR', 'France'],
  ],
  sim: [['st_sim_1', 'Boutique de démonstration', 'br_test', 'shopify', 'EUR', 'France']],
} as const;

const PRODUCTS = {
  prod: [
    ['pd_chemise', 'OL-CHM-01', 'Chemise lin blanc', 'st_oak_fr', 41, 89, 142, 40],
    ['pd_pantalon', 'OL-PNT-02', 'Pantalon fluide beige', 'st_oak_fr', 52, 109, 61, 30],
    ['pd_robe', 'OL-ROB-03', 'Robe midi noire', 'st_oak_fr', 58, 129, 12, 25],
    ['pd_manteau', 'OL-MTC-04', 'Manteau laine recyclée', 'st_oak_fr', 119, 249, 34, 15],
    ['pd_tee', 'OL-TEE-05', 'T-shirt coton bio', 'st_oak_us', 17, 39, 210, 60],
    ['pd_short', 'NA-SHT-01', 'Short running Pro', 'st_nova_eu', 26, 59, 88, 40],
    ['pd_legging', 'NA-LEG-02', 'Legging compression', 'st_nova_eu', 31, 69, 7, 35],
    ['pd_chaussure', 'NA-CHS-03', 'Chaussure trail carbone', 'st_nova_eu', 108, 189, 51, 20],
    ['pd_serum', 'LU-SER-01', 'Sérum vitamine C', 'st_lum_fr', 12, 42, 320, 80],
    ['pd_creme', 'LU-CRM-02', 'Crème hydratante nuit', 'st_lum_fr', 14, 48, 18, 70],
  ],
  sim: [
    ['pd_sim_a', 'SIM-A', 'Produit de démonstration A', 'st_sim_1', 19, 49, 50, 20],
    ['pd_sim_b', 'SIM-B', 'Produit de démonstration B', 'st_sim_1', 30, 79, 9, 20],
  ],
} as const;

const CAMPAIGNS = [
  ['cmp_oak_meta', 'st_oak_fr', 'meta', 'Meta – Prospection Bamboo', 180],
  ['cmp_oak_goog', 'st_oak_fr', 'google', 'Google – Search Marque', 120],
  ['cmp_oak_tiktok', 'st_oak_fr', 'tiktok', 'TikTok – Robe midi UGC', 90],
  ['cmp_us_meta', 'st_oak_us', 'meta', 'Meta US – Retargeting 7j', 140],
  ['cmp_nova_meta', 'st_nova_eu', 'meta', 'Meta – Trail Spring', 160],
  ['cmp_nova_goog', 'st_nova_eu', 'google', 'Google – Performance Max', 110],
  ['cmp_lum_tiktok', 'st_lum_fr', 'tiktok', 'TikTok – Sérum Avant/Après', 80],
] as const;

export async function seedDemo(force = false): Promise<{ seeded: boolean }> {
  const db = await getDb();
  // Le marqueur vit dans `settings` : compter les magasins serait trompeur,
  // les tests et les connecteurs peuvent créer des magasins sans données de démo.
  const marker = await db.one<{ value: boolean }>(`SELECT value FROM settings WHERE key = 'demo_seed'`);
  if (marker?.value && !force) return { seeded: false };

  if (force) {
    await db.exec(`TRUNCATE order_items, orders, customers, products, ad_metrics, ad_campaigns, ad_accounts,
      workflow_runs, workflows, tickets, webhook_events,
      stores, brands, agents, agent_runs, missions, mission_events, approvals, alerts, tasks,
      audit_log, sessions, users, integration_logs, integrations RESTART IDENTITY CASCADE`);
  }

  // --- utilisateurs & rôles ------------------------------------------------
  const users: Array<[string, string, string, string, string[]]> = [
    ['us_owner', 'yasmine@aiprice.io', 'Yasmine Ait Ali', 'owner', ['*']],
    ['us_admin', 'thomas@aiprice.io', 'Thomas Bernard', 'admin', ['*']],
    ['us_mgr', 'sarah@aiprice.io', 'Sarah Cohen', 'manager', ['st_oak_fr', 'st_oak_us']],
    ['us_analyst', 'karim@aiprice.io', 'Karim Idrissi', 'analyst', ['*']],
    ['us_ops', 'lucie@aiprice.io', 'Lucie Martin', 'operator', ['st_nova_eu']],
    ['us_viewer', 'board@aiprice.io', 'Comité de direction', 'viewer', ['*']],
  ];
  await db.batch(users.map(([id, email, name, role, stores]) => [
    `INSERT INTO users (id, email, name, role, stores, password_hash) VALUES ($1,$2,$3,$4,$5,$6)`,
    [id, email, name, role, stores, hashPassword('aiprice')],
  ]));

  // --- marques / magasins / produits ---------------------------------------
  for (const env of ['prod', 'sim'] as const) {
    await db.batch([
      ...BRANDS[env].map(([id, name, desc]) => [
        `INSERT INTO brands (id, env, name, description) VALUES ($1,$2,$3,$4)`, [id, env, name, desc]] as [string, unknown[]]),
      ...STORES[env].map(([id, name, brand, platform, currency, market]) => [
        `INSERT INTO stores (id, env, name, brand_id, platform, currency, market) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, env, name, brand, platform, currency, market]] as [string, unknown[]]),
      ...PRODUCTS[env].map(([id, sku, name, storeId, cost, price, stock, reorder]) => [
        `INSERT INTO products (id, env, store_id, sku, name, cost, price, stock, reorder_at, supplier)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Fournisseur EU')`,
        [id, env, storeId, sku, name, cost, price, stock, reorder]] as [string, unknown[]]),
    ]);
  }

  // --- clients & commandes -------------------------------------------------
  const first = ['Amine', 'Claire', 'Luca', 'Sofia', 'Noah', 'Inès', 'Marc', 'Léa', 'Youssef', 'Emma', 'Hugo', 'Nina'];
  const last = ['Bennani', 'Dupont', 'Rossi', 'García', 'Miller', 'Haddad', 'Leroy', 'Moreau', 'El Amrani', 'Schmidt'];
  const channels = ['Shopify', 'Shopify', 'Shopify', 'Meta Ads', 'TikTok Ads', 'Google Ads', 'Email', 'Direct'];
  const fx: Record<string, number> = { EUR: 1.08, USD: 1 };

  for (const env of ['prod', 'sim'] as const) {
    const customers: Array<{ id: string; created: string; country: string }> = [];
    // Toutes les lignes du jeu de démonstration sont écrites en un lot
    // (`db.batch`), un seul aller-retour par environnement.
    const statements: Array<[string, unknown[]]> = [];
    const count = env === 'prod' ? 140 : 25;
    for (let i = 0; i < count; i += 1) {
      const id = `cu_${env}_${String(i).padStart(4, '0')}`;
      const created = iso(new Date(TODAY.getTime() - int(120, 900) * 86400000));
      const country = pick(['FR', 'US', 'BE', 'ES', 'MA']);
      const name = `${pick(first)} ${pick(last)}`;
      statements.push([
        `INSERT INTO customers (id, env, name, email, country, created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
        [id, env, name, `client${i}@example.com`, country, created]]);
      customers.push({ id, created, country });
    }

    type ProductRow = readonly [string, string, string, string, number, number, number, number];
    const productsByStore = new Map<string, ProductRow[]>();
    for (const p of PRODUCTS[env]) {
      const list = productsByStore.get(p[3]) ?? [];
      list.push(p);
      productsByStore.set(p[3], list);
    }

    for (let d = 0; d < DAYS; d += 1) {
      const day = new Date(TODAY.getTime() - (DAYS - 1 - d) * 86400000);
      const dow = day.getUTCDay();
      const seasonal = 1 + (dow === 5 || dow === 6 ? 0.28 : 0) + (day.getUTCMonth() === 10 ? 0.35 : 0);
      const growth = 0.85 + 0.35 * (d / DAYS);
      const dip = d > DAYS - 12 ? 0.72 : 1;
      const n = Math.floor((8 + rand() * 10) * seasonal * growth * dip * (env === 'prod' ? 1 : 0.25));
      for (let o = 0; o < n; o += 1) {
        const store = pick(STORES[env] as unknown as Array<[string, string, string, string, string, string]>);
        const [storeId, , , , currency] = store;
        const catalog = productsByStore.get(storeId) ?? [...PRODUCTS[env]];
        const lines = Array.from({ length: Math.min(catalog.length, pick([1, 1, 2, 2, 3])) },
          () => pick(catalog));
        let gross = 0;
        let cogs = 0;
        const orderId = `or_${env}_${d}_${o}_${int(1000, 9999)}`;
        const items: Array<[string, number, number, number]> = [];
        for (const line of lines) {
          const qty = pick([1, 1, 1, 2, 2, 3]);
          const unitPrice = line[5] * (rand() < 0.22 ? 0.9 : 1);
          gross += unitPrice * qty;
          cogs += line[4] * qty;
          items.push([line[0], qty, unitPrice, line[4]]);
        }
        const discount = rand() < 0.25 ? gross * pick([0.1, 0.15, 0.2]) : 0;
        const refunds = rand() < 0.035 ? gross * 0.35 : 0;
        const shipping = gross > 120 ? 0 : 4.9;
        const tax = (gross - discount) * 0.2;
        const customer = pick(customers);
        const createdAt = new Date(day.getTime() + int(6, 22) * 3600000);
        statements.push([
          `INSERT INTO orders (id, env, store_id, customer_id, created_at, status, channel, currency, fx_to_usd,
             gross, discount, refunds, shipping, tax, cogs)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [orderId, env, storeId, customer.id, iso(createdAt),
            refunds ? 'refunded' : d < DAYS - 3 ? 'fulfilled' : 'processing',
            pick(channels), currency, fx[currency] ?? 1,
            r2(gross), r2(discount), r2(refunds), r2(shipping), r2(tax), r2(cogs)]]);
        for (const [productId, qty, unitPrice, unitCost] of items) {
          statements.push([
            `INSERT INTO order_items (order_id, product_id, sku, qty, unit_price, unit_cost) VALUES ($1,$2,$3,$4,$5,$6)`,
            [orderId, productId, PRODUCTS[env].find((p) => p[0] === productId)?.[1] ?? '', qty, r2(unitPrice), unitCost]]);
        }
      }
    }
    await db.batch(statements);
  }

  // --- comptes et métriques publicitaires ----------------------------------
  for (const env of ['prod', 'sim'] as const) {
    const adStatements: Array<[string, unknown[]]> = [];
    for (const platform of ['meta', 'tiktok', 'google'] as const) {
      const accountId = `adacc_${platform}_${env}`;
      const storeId = env === 'prod'
        ? (platform === 'meta' ? 'st_oak_fr' : platform === 'tiktok' ? 'st_lum_fr' : 'st_nova_eu')
        : 'st_sim_1';
      adStatements.push([
        `INSERT INTO ad_accounts (id, env, store_id, platform, remote_id, name) VALUES ($1,$2,$3,$4,$5,$6)`,
        [accountId, env, storeId, platform, `act_${platform}_${env}`, `${platform} — compte de démonstration`]]);
    }
    for (const [cmpId, storeId, platform, name, budget] of CAMPAIGNS) {
      if (env === 'sim' && !['cmp_oak_meta', 'cmp_lum_tiktok'].includes(cmpId)) continue;
      const accountId = `adacc_${platform}_${env}`;
      const realStore = env === 'sim' ? 'st_sim_1' : storeId;
      adStatements.push([
        `INSERT INTO ad_campaigns (id, env, ad_account_id, remote_id, name, objective, daily_budget, status,
            started_on) VALUES ($1,$2,$3,$4,$5,'conversions',$6,'active',$7)`,
        [`${cmpId}_${env}`, env, accountId, `${cmpId}_${env}`, name, budget,
          dayIso(new Date(TODAY.getTime() - DAYS * 86400000))]]);
      void realStore;
      // Google Ads en panne depuis J-18 : source de l'alerte d'intégration.
      const brokenFrom = platform === 'google' ? DAYS - 18 : null;
      for (let d = 0; d < DAYS; d += 1) {
        if (brokenFrom !== null && d >= brokenFrom) continue;
        const day = new Date(TODAY.getTime() - (DAYS - 1 - d) * 86400000);
        const week = day.getUTCDay() === 5 || day.getUTCDay() === 6 ? 1.22 : 1;
        const spend = budget * (0.72 + rand() * 0.36) * week * (env === 'prod' ? 1 : 0.2);
        const cpc = 0.35 + rand() * 0.8;
        const clicks = Math.max(1, Math.round(spend / cpc));
        const impressions = Math.round(clicks / (0.008 + rand() * 0.024));
        const conversions = Math.max(0, Math.round(clicks * (0.012 + rand() * 0.033)));
        const revenue = conversions * (45 + rand() * 90);
        adStatements.push([
          `INSERT INTO ad_metrics (env, campaign_id, day, impressions, clicks, conversions, spend, revenue)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [env, `${cmpId}_${env}`, dayIso(day), impressions, clicks, conversions, r2(spend), r2(revenue)]]);
      }
    }
    await db.batch(adStatements);
  }

  // --- agents, missions, workflows simulés --------------------------------
  for (const env of ['prod', 'sim'] as const) {
    const agents: Array<[string, string, string, string, string, string[]]> = [
      ['ag_exec', 'Executive Agent', 'Synthèse exécutive & alertes', 'v1', 'active', ['bi.query', 'reports.generate']],
      ['ag_marketing', 'Marketing Agent', 'Optimisation des campagnes Ads', 'v1', 'active', ['ads.read', 'ads.propose_budget']],
      ['ag_seo', 'SEO Agent', 'Contenu & SEO catalogue', 'v1', 'paused', ['catalog.write']],
      ['ag_ops', 'Operations Agent', 'Stocks & réassort', 'v2', 'active', ['inventory.read', 'tasks.write']],
      ['ag_analyst', 'Business Analyst Agent', 'Q&A data en langage naturel', 'v2', 'active', ['bi.query']],
      ['ag_finance', 'Finance Agent', 'P&L et marge', 'v2', 'failing', ['finance.read']],
      ['ag_support', 'Support Agent', 'Tri et réponse tickets', 'v2', 'active', ['tickets.draft']],
    ];
    for (const [id, name, role, layer, status, tools] of agents) {
      await db.query(
        `INSERT INTO agents (id, env, name, role, layer, system_prompt, model, tools, status)
         VALUES ($1,$2,$3,$4,$5,$6,'gpt-4.1-mini',$7,$8)`,
        [`${id}_${env}`, env, name, role, layer,
          'Tu ne cites que les chiffres fournis par les outils AiPrice. Toute recommandation chiffrée doit être sourcée.',
          tools, status]);
      const successes = 7;
      for (let r = 0; r < (env === 'prod' ? 14 : 4); r += 1) {
        const failed = (status === 'failing' && r % 2 === 0) || (rand() < 0.12);
        const tokens = int(2000, 26000);
        await db.query(
          `INSERT INTO agent_runs (id, agent_id, started_at, status, latency_ms, tokens, cost_usd, summary)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [`run_${env}_${id}_${r}`, `${id}_${env}`,
            iso(new Date(Date.now() - int(1, 240) * 3600000)),
            failed && r >= successes ? 'failed' : 'success', int(1200, 9000), tokens,
            Math.round(tokens * 0.0000023 * 10000) / 10000,
            failed && r >= successes ? 'Timeout du connecteur' : 'Exécution terminée']);
      }
    }

    const missions: Array<[string, string, string, string[], string, number, number, string]> = [
      ['ms_1204', 'Relancer la rentabilité de la collection Automne', 'Identifier les 3 leviers de marge les plus rapides et préparer un plan chiffré.', ['ag_exec', 'ag_finance'], 'high', 180000, 62000, 'running'],
      ['ms_1205', 'Réduire le CAC sur TikTok FR', 'CAC TikTok en hausse de 22 % sur 14 jours : proposer un nouveau découpage d’audiences.', ['ag_marketing'], 'high', 90000, 41000, 'awaiting_approval'],
      ['ms_1206', 'Audit des stocks à risque', 'Lister les SKU sous le seuil d’alerte et générer les tâches de réassort.', ['ag_ops'], 'medium', 60000, 60000, 'done'],
      ['ms_1207', 'Synthèse exécutive hebdomadaire', 'Produire la synthèse de la semaine : CA, marge, ROAS, alertes, 3 recommandations.', ['ag_analyst'], 'low', 40000, 18000, 'paused'],
    ];
    for (const [id, title, objective, agentIds, priority, budget, used, status] of missions) {
      await db.query(
        `INSERT INTO missions (id, env, title, objective, agent_ids, priority, token_budget, token_used, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'us_owner')`,
        [`${id}_${env}`, env, title, objective, agentIds.map((a) => `${a}_${env}`), priority, budget,
          env === 'prod' ? used : Math.round(used * 0.2), status]);
    }
    for (const [i, msg] of ['Mission créée', 'Agents assignés', 'Lecture du P&L', 'Calcul de marge par SKU', 'Détection : coût laine +14 %', 'Proposition de re-prix +6 %'].entries()) {
      await db.query(
        `INSERT INTO mission_events (mission_id, at, kind, message, actor) VALUES ($1,$2,$3,$4,$5)`,
        [`ms_1204_${env}`, iso(new Date(Date.now() - (6 - i) * 900000)), i < 2 ? 'state' : 'insight', msg, 'ag_exec_' + env]);
    }

    const approvals: Array<[string, string, string, string, string, string]> = [
      ['ap_1', 'ads.budget_change', 'Augmenter le budget TikTok de 90 à 140 €/jour', 'ROAS TikTok à 4,1 sur 7 jours contre 2,3 en moyenne.', 'medium', 'pending'],
      ['ap_2', 'catalog.price_change', 'Re-prix robe midi +6 %', 'Coût laine +14 % : restaure la marge brute à 62 %.', 'medium', 'pending'],
      ['ap_3', 'ads.pause_campaign', 'Suspendre Google – Performance Max', 'Plus aucune donnée fiable depuis 18 jours.', 'high', 'pending'],
    ];
    for (const [id, action, justification, impact, risk, status] of approvals) {
      if (env === 'sim' && id !== 'ap_1') continue;
      const kind = action.startsWith('ads.budget') ? 'meta' : action.startsWith('catalog') ? 'shopify' : 'google';
      await db.query(
        `INSERT INTO approvals (id, env, action, params, justification, expected_impact, risk, requested_by, status)
         VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,'ag_marketing_${env}',$8)`,
        [`${id}_${env}`, env, action,
          JSON.stringify({ integration_kind: kind, campaign: action.startsWith('ads.budget') ? 'cmp_oak_tiktok_prod' : undefined, sku: action.startsWith('catalog') ? 'OL-ROB-03' : undefined, daily_budget: action.startsWith('ads.budget') ? 140 : undefined, price: action.startsWith('catalog') ? 137 : undefined }),
          justification, impact, risk, status]);
    }

    await db.query(
      `INSERT INTO alerts (id, env, kind, severity, title, body, link) VALUES
        ($1,$2,'revenue_drop','critical',$3,$4,'/analytics'),
        ($5,$2,'low_stock','warning',$6,$7,'/operations'),
        ($8,$2,'integration','critical',$9,$10,'/integrations')`,
      [`al_1_${env}`, env, 'CA en baisse de 30 % sur 7 jours',
        'La chute est concentrée sur Oak & Linen FR et corrélée à l’arrêt de Google Ads.', `al_2_${env}`,
        '3 SKU sous le seuil d’alerte', 'Legging compression, Robe midi et Crème hydratante sont à réapprovisionner.',
        `al_3_${env}`, 'Google Ads : erreurs d’authentification',
        'Le connecteur Google Ads est en incident : métriques indisponibles, pas extrapolées.']);

    const tasks: Array<[string, string, string, string, string]> = [
      ['tk_882', 'Réassort legging compression (120 u.)', 'todo', 'Lucie Martin', 'high'],
      ['tk_883', 'Renégocier le prix laine fournisseur IT', 'doing', 'Sarah Cohen', 'high'],
      ['tk_884', 'Brief créa TikTok robe midi v2', 'review', 'Thomas Bernard', 'normal'],
      ['tk_885', 'Brancher les connecteurs en production', 'todo', 'Karim Idrissi', 'normal'],
      ['tk_886', 'Documenter le modèle de données unifié', 'done', 'Thomas Bernard', 'low'],
    ];
    for (const [id, title, status, assignee, priority] of tasks) {
      await db.query(
        `INSERT INTO tasks (id, env, title, status, assignee, priority, created_by) VALUES ($1,$2,$3,$4,$5,$6,'system')`,
        [`${id}_${env}`, env, title, status, assignee, priority]);
    }

    // Intégrations : présentes mais non configurées (aucun secret en base).
    const integrations: Array<[string, string, string, string | null]> = [
      ['int_shopify', 'Shopify — Oak & Linen FR', 'shopify', 'st_oak_fr'],
      ['int_shopify_us', 'Shopify — Oak & Linen US', 'shopify', 'st_oak_us'],
      ['int_meta', 'Meta Ads', 'meta', null],
      ['int_tiktok', 'TikTok Ads', 'tiktok', null],
      ['int_google', 'Google Ads', 'google', null],
      ['int_slack', 'Slack — #ops-aiprice', 'slack', null],
      ['int_email', 'E-mail transactionnel', 'smtp', null],
    ];
    for (const [id, name, kind, storeId] of integrations) {
      if (env === 'sim' && !['int_shopify', 'int_meta'].includes(id)) continue;
      await db.query(
        `INSERT INTO integrations (id, env, kind, name, store_id, status, config)
         VALUES ($1,$2,$3,$4,$5,'not_configured',$6::jsonb)`,
        [`${id}_${env}`, env, kind, name, env === 'sim' ? 'st_sim_1' : storeId,
          JSON.stringify(kind === 'shopify' ? { shop_domain: '' } : {})]);
    }

    // Un seul connecteur est volontairement en incident : l'interface doit
    // afficher « indisponible », jamais extrapoler les métriques manquantes.
    if (env === 'prod') {
      await db.query(
        `UPDATE integrations SET status = 'error', error_count = 6,
                last_error = 'HTTP 401 — invalid_grant : refresh token révoqué (depuis J-18)'
          WHERE id = 'int_google_prod'`);
    }

    const workflows: Array<[string, string, string, string, unknown[], unknown[], string, Date | null]> = [
      ['wf_stock', 'Alerte stock bas → tâche + approbation',
        'Déclenché quand un SKU passe sous son seuil : crée une tâche de réassort et notifie le manager.',
        JSON.stringify({ type: 'event', config: { event: 'inventory.low_stock' } }),
        [
          { id: 'n1', type: 'trigger', label: 'Événement stock bas', x: 40, y: 140, config: { event: 'inventory.low_stock' } },
          { id: 'n2', type: 'condition', label: 'Stock ≤ seuil', x: 250, y: 140, config: { expr: 'stock <= reorder_at' } },
          { id: 'n3', type: 'agent', label: 'Operations Agent', x: 460, y: 60, config: { agent: 'Operations Agent' } },
          { id: 'n4', type: 'approval', label: 'Validation manager', x: 460, y: 220, config: { risk: 'medium' } },
          { id: 'n5', type: 'action', label: 'Créer tâche Kanban', x: 670, y: 140, config: { api: 'POST /api/tasks' } },
          { id: 'n6', type: 'notify', label: 'Notifier #ops', x: 860, y: 140, config: { channel: 'slack' } },
        ],
        [{ from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }, { from: 'n3', to: 'n4' },
          { from: 'n4', to: 'n5' }, { from: 'n5', to: 'n6' }],
        'active', new Date(TODAY.getTime() - 3 * 3600000)],
      ['wf_budget', "Dérive de budget pub → demande d'approbation",
        'Si le spend quotidien dépasse 120 % du budget pendant 2 jours, l’agent Marketing prépare un arbitrage.',
        JSON.stringify({ type: 'schedule', config: { cron: '0 7 * * *' } }),
        [
          { id: 'n1', type: 'trigger', label: 'Chaque matin 07:00', x: 40, y: 140, config: { cron: '0 7 * * *' } },
          { id: 'n2', type: 'action', label: 'Lire le spend J-2', x: 250, y: 140, config: { api: 'GET /api/ads' } },
          { id: 'n3', type: 'condition', label: 'Dérive > 20 %', x: 460, y: 140, config: { expr: 'spend > budget * 1.2' } },
          { id: 'n4', type: 'agent', label: 'Marketing Agent', x: 670, y: 140, config: { agent: 'Marketing Agent' } },
          { id: 'n5', type: 'approval', label: 'Approbation budget', x: 860, y: 140, config: { risk: 'high' } },
        ],
        [{ from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }, { from: 'n3', to: 'n4' }, { from: 'n4', to: 'n5' }],
        'active', new Date(TODAY.getTime() - 86400000)],
      ['wf_report', 'Rapport hebdo — lundi 08:00',
        'Génère le rapport exécutif hebdomadaire et l’envoie au comité de direction.',
        JSON.stringify({ type: 'schedule', config: { cron: '0 8 * * 1' } }),
        [
          { id: 'n1', type: 'trigger', label: 'Lundi 08:00', x: 40, y: 140, config: { cron: '0 8 * * 1' } },
          { id: 'n2', type: 'action', label: 'Agréger KPI 7 j', x: 250, y: 140, config: { api: 'GET /api/dashboard' } },
          { id: 'n3', type: 'agent', label: 'Business Analyst Agent', x: 460, y: 140, config: { agent: 'Business Analyst Agent' } },
          { id: 'n4', type: 'action', label: 'Générer le PDF', x: 670, y: 140, config: { api: 'POST /api/reports' } },
          { id: 'n5', type: 'notify', label: 'Envoyer au CODIR', x: 860, y: 140, config: { channel: 'email' } },
        ],
        [{ from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }, { from: 'n3', to: 'n4' }, { from: 'n4', to: 'n5' }],
        'active', new Date(TODAY.getTime() - 2 * 86400000)],
      ['wf_support', 'Ticket entrant → réponse IA → escalade',
        'Classe le ticket, propose une réponse IA et escalade si le client est mécontent.',
        JSON.stringify({ type: 'webhook', config: { path: '/api/webhooks/shopify' } }),
        [
          { id: 'n1', type: 'trigger', label: 'Webhook ticket', x: 40, y: 140, config: { path: '/api/webhooks/shopify' } },
          { id: 'n2', type: 'agent', label: 'Support Agent', x: 250, y: 140, config: { agent: 'Support Agent' } },
          { id: 'n3', type: 'condition', label: 'Sentiment négatif ?', x: 460, y: 140, config: { expr: 'sentiment < -0.3' } },
          { id: 'n4', type: 'notify', label: 'Escalader à un humain', x: 670, y: 60, config: { channel: 'email' } },
          { id: 'n5', type: 'action', label: 'Envoyer la réponse', x: 670, y: 220, config: { api: 'POST /api/operations/tickets' } },
        ],
        [{ from: 'n1', to: 'n2' }, { from: 'n2', to: 'n3' }, { from: 'n3', to: 'n4' }, { from: 'n3', to: 'n5' }],
        'draft', null],
    ];
    for (const [id, name, description, trigger, nodes, edges, status, lastRun] of workflows) {
      if (env === 'sim' && !['wf_stock', 'wf_report'].includes(id)) continue;
      await db.query(
        `INSERT INTO workflows (id, env, name, description, trigger, nodes, edges, status, last_run_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9)`,
        [`${id}_${env}`, env, name, description, trigger, JSON.stringify(nodes), JSON.stringify(edges), status,
          lastRun ? lastRun.toISOString() : null]);
    }
    const runs: Array<[string, string, string, string, unknown[]]> = [
      ['wfr_1', 'wf_stock', 'success', new Date(TODAY.getTime() - 3 * 3600000).toISOString(), [
        { node: 'Événement stock bas', status: 'ok', ms: 4, detail: 'pd_legging : stock 7 ≤ 35' },
        { node: 'Stock ≤ seuil', status: 'ok', ms: 2, detail: 'condition vraie' },
        { node: 'Operations Agent', status: 'ok', ms: 2410, detail: 'réassort suggéré : 120 unités' },
        { node: 'Validation manager', status: 'ok', ms: 3600000, detail: 'approuvé par Sarah Cohen' },
        { node: 'Créer tâche Kanban', status: 'ok', ms: 87, detail: 'tk_882' },
        { node: 'Notifier #ops', status: 'ok', ms: 240, detail: 'message envoyé' },
      ]],
      ['wfr_2', 'wf_budget', 'failed', new Date(TODAY.getTime() - 86400000).toISOString(), [
        { node: 'Chaque matin 07:00', status: 'ok', ms: 3, detail: '' },
        { node: 'Lire le spend J-2', status: 'ok', ms: 120, detail: '1 842 €' },
        { node: 'Dérive > 20 %', status: 'ok', ms: 1, detail: '1 842 > 1 440' },
        { node: 'Marketing Agent', status: 'failed', ms: 30000, detail: 'délai dépassé côté fournisseur' },
      ]],
    ];
    for (const [id, wf, status, at, log] of runs) {
      if (env === 'sim' && id === 'wfr_2') continue;
      await db.query(
        `INSERT INTO workflow_runs (id, workflow_id, env, started_at, status, log)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
        [`${id}_${env}`, `${wf}_${env}`, env, at, status, JSON.stringify(log)]);
    }

    const tickets: Array<[string, string, string, string, string, string | null]> = [
      ['tc_1', 'Commande #4821 non reçue après 9 jours',
        'Bonjour, ma commande du 1er décembre est toujours « en préparation ». Pouvez-vous me confirmer la livraison ?',
        'high', 'ai_drafted', 'Bonjour, nous avons vérifié : votre colis est en transit et arrive sous 48 h. Nous vous remboursons les frais de port.'],
      ['tc_2', 'Retour robe midi — taille trop petite',
        'La robe taille petit, je souhaite un échange en M.',
        'normal', 'open', null],
      ['tc_3', 'Facture TVA manquante',
        'Merci de m’envoyer la facture avec TVA intracommunautaire pour ma compta.',
        'normal', 'escalated', null],
      ['tc_4', 'Demande de remise revendeur',
        'Nous souhaitons référencer vos produits, quelles sont vos conditions B2B ?',
        'low', 'closed', 'Dossier transmis au pôle grands comptes.'],
    ];
    for (const [id, subject, body, priority, status, reply] of tickets) {
      if (env === 'sim' && id !== 'tc_2') continue;
      await db.query(
        `INSERT INTO tickets (id, env, subject, body, priority, status, ai_reply, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [`${id}_${env}`, env, subject, body, priority, status, reply,
          new Date(TODAY.getTime() - 6 * 86400000).toISOString()]);
    }
  }

  await db.query(
    `INSERT INTO settings (key, value) VALUES ('demo_seed', 'true'::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = 'true'::jsonb`);
  return { seeded: true };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
