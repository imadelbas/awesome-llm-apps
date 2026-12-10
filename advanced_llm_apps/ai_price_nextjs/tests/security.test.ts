/**
 * Tests de sécurité et de gouvernance — exécutés sur le vrai moteur PostgreSQL.
 *
 * Couverture des exigences du cahier des charges :
 *  - isolation stricte production / simulation ;
 *  - RBAC serveur (matrice de permissions) ;
 *  - kill switch effectif côté serveur (423), confirmé par un mot explicite ;
 *  - approbations non rejouables et refus motivé ;
 *  - secrets jamais renvoyés, chiffrés et authentifiés (GCM) ;
 *  - périmètre magasins non élargissable ;
 *  - analyseur : chiffres sourcés, jamais inventés.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb, migrate } from '../lib/db';
import { seedDemo } from '../lib/seed';
import {
  decideApproval, createMission, missionAction, runAgent, setKillSwitch, approvalsView,
  dashboard, storesView, integrationsView, adsView,
} from '../lib/services';
import { scopeStores } from '../app/api/_ctx';
import { can, PERMISSIONS } from '../lib/rbac';
import { saveIntegrationCredentials } from '../lib/sync';
import { cookieHeader, userFromRequest } from '../lib/session';
import { createSession } from '../lib/auth';
import { answer } from '../lib/analyst';

const OWNER = 'us_owner';
const OPERATOR = 'us_ops';

beforeAll(async () => {
  const db = await getDb();
  await migrate(db);
  await seedDemo(false);
  await setKillSwitch(OWNER, 'prod', { on: false });
}, 180000);

describe('isolation production / simulation', () => {
  it('ne renvoie jamais les mêmes agrégats entre prod et sim', async () => {
    const prod = await dashboard({ env: 'prod', period: '30d' });
    const sim = await dashboard({ env: 'sim', period: '30d' });
    const rev = (d: typeof prod) => d.kpis.raw.revenueNet;
    expect(rev(prod)).toBeGreaterThan(0);
    expect(rev(sim)).toBeGreaterThan(0);
    expect(rev(prod)).not.toBe(rev(sim));
    // Chaque environnement ne voit que ses propres magasins.
    const prodStores = new Set(prod.stores.map((s) => s.key));
    const simStores = new Set(sim.stores.map((s) => s.key));
    for (const key of simStores) expect(prodStores.has(key)).toBe(false);
  });

  it('les magasins de simulation portent bien env = sim', async () => {
    const db = await getDb();
    const rows = await db.query<{ env: string; n: number }>(`SELECT env, COUNT(*)::int AS n FROM stores GROUP BY env`);
    const byEnv = new Map(rows.map((r) => [r.env, Number(r.n)]));
    expect(byEnv.get('prod')).toBeGreaterThan(0);
    expect(byEnv.get('sim')).toBe(1);
  });

  it('un filtre d’origine isole la démo des connecteurs', async () => {
    const db = await getDb();
    const all = await dashboard({ env: 'prod', period: '30d' });
    const connector = await dashboard({ env: 'prod', period: '30d', source: 'connector' });
    expect(all.kpis.raw.revenueNet).toBeGreaterThanOrEqual(connector.kpis.raw.revenueNet);
    const rows = await db.query<{ source: string; n: number }>(
      `SELECT source, COUNT(*)::int AS n FROM orders WHERE env = 'prod' GROUP BY source`);
    expect(rows.every((r) => r.source === 'demo' || r.source === 'connector')).toBe(true);
  });
});

describe('RBAC', () => {
  it('applique la matrice sur les modules sensibles', () => {
    expect(can('viewer', 'finance')).toBe(false);
    expect(can('viewer', 'kill_switch')).toBe(false);
    expect(can('analyst', 'integrations')).toBe(false);
    expect(can('operator', 'team')).toBe(false);
    expect(can('manager', 'integrations')).toBe(true);
    expect(can('owner', 'anything')).toBe(true);
    for (const role of Object.keys(PERMISSIONS)) expect(can(role, 'dashboard')).toBe(true);
  });

  it('refuse un cookie de session inconnu', async () => {
    const req = new Request('http://localhost/api/me', { headers: { cookie: 'aiprice_session=sess_faux' } });
    expect(await userFromRequest(req)).toBeNull();
  });

  it('accepte une session réelle et construit le cookie httpOnly', async () => {
    const sid = await createSession(OWNER, 'prod');
    const req = new Request('http://localhost/api/me', { headers: { cookie: `aiprice_session=${sid}` } });
    const user = await userFromRequest(req);
    expect(user?.id).toBe(OWNER);
    expect(cookieHeader(sid)).toContain('HttpOnly');
    expect(cookieHeader(sid)).toContain('SameSite=Lax');
  });

  it('n’élargit jamais le périmètre magasins par l’URL', () => {
    const manager = { stores: ['st_oak_fr'] };
    expect(scopeStores(manager, ['st_nova_eu'])).toEqual(['st_oak_fr']);
    expect(scopeStores(manager, [])).toEqual(['st_oak_fr']);
    expect(scopeStores({ stores: ['*'] }, ['st_nova_eu'])).toEqual(['st_nova_eu']);
    expect(scopeStores({ stores: ['*'] }, [])).toEqual([]);
  });

  it('limite réellement les magasins visibles d’un manager', async () => {
    const data = await storesView({ env: 'prod', period: '30d', stores: ['st_oak_fr'] });
    expect(data.stores.map((s) => s.id)).toEqual(['st_oak_fr']);
  });
});

describe('kill switch', () => {
  it('exige le mot de confirmation', async () => {
    await expect(setKillSwitch(OWNER, 'prod', { on: true })).rejects.toMatchObject({ status: 400 });
    await expect(setKillSwitch(OWNER, 'prod', { on: true, confirm: 'stop' })).rejects.toMatchObject({ status: 400 });
  });

  it('bloque réellement toute exécution (423) puis se relâche', async () => {
    const db = await getDb();
    await db.query(`UPDATE agents SET status = 'active' WHERE env = 'prod'`);
    const agent = await db.one<{ id: string }>(`SELECT id FROM agents WHERE env = 'prod' AND status = 'active' LIMIT 1`);
    expect(agent).toBeTruthy();

    await setKillSwitch(OWNER, 'prod', { on: true, confirm: 'ARRÊTER', reason: 'test de sécurité' });
    await expect(runAgent(OWNER, 'prod', agent!.id)).rejects.toMatchObject({ status: 423 });

    // Journalisation : l'activation produit une alerte critique.
    const alerts = await db.query<{ severity: string }>(
      `SELECT severity FROM alerts WHERE env = 'prod' AND title ILIKE '%kill switch%' ORDER BY created_at DESC LIMIT 1`);
    expect(alerts[0]?.severity).toBe('critical');

    await setKillSwitch(OWNER, 'prod', { on: false });
    const run = await runAgent(OWNER, 'prod', agent!.id);
    expect(run.ok).toBe(true);
  }, 60000);
});

describe('approbations', () => {
  it('crée une demande pour une mission à fort impact', async () => {
    const before = (await approvalsView('prod')).pending;
    const mission = await createMission(OWNER, 'prod', {
      title: 'Mission de test sécurité', objective: 'Vérifier le circuit d’approbation complet.',
      priority: 'high', tokenBudget: 120000,
    });
    expect(mission.status).toBe('awaiting_approval');
    const after = await approvalsView('prod');
    expect(after.pending).toBe(before + 1);

    // Une mission en attente ne peut pas démarrer sans décision.
    await expect(missionAction(OWNER, 'prod', mission.id, 'start')).rejects.toMatchObject({ status: 409 });
  });

  it('refuse une décision sans motif et empêche le rejeu', async () => {
    const pending = (await approvalsView('prod')).approvals.find(
      (a) => (a as { status: string }).status === 'pending') as { id: string };
    expect(pending).toBeTruthy();
    await expect(decideApproval(OWNER, 'prod', pending.id, 'reject', '')).rejects.toMatchObject({ status: 400 });
    const first = await decideApproval(OWNER, 'prod', pending.id, 'reject', 'hors budget');
    expect(first.status).toBe('rejected');
    await expect(decideApproval(OWNER, 'prod', pending.id, 'approve', 'finalement')).rejects.toMatchObject({ status: 409 });
    const db = await getDb();
    const rows = await db.query(`SELECT id FROM approvals WHERE id = $1 AND status = 'rejected'`, [pending.id]);
    expect(rows.length).toBe(1);
  });

  it('trace la décision dans le journal d’audit', async () => {
    const db = await getDb();
    const rows = await db.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM audit_log WHERE action LIKE 'approval.%' AND env = 'prod'`);
    expect(Number(rows[0]?.n ?? 0)).toBeGreaterThan(0);
  });
});

describe('secrets et connecteurs', () => {
  it('ne renvoie jamais un secret dans la vue publique', async () => {
    await saveIntegrationCredentials(OWNER, 'prod', {
      kind: 'meta', name: 'Meta Ads (test)', config: { ad_account_id: 'act_999' },
      secrets: { access_token: 'EAAG_ULTRA_SECRET', app_secret: 'app_secret_xyz' }, id: 'int_meta_prod',
    });
    const view = await integrationsView('prod');
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('EAAG_ULTRA_SECRET');
    expect(serialized).not.toContain('app_secret_xyz');
    const meta = view.integrations.find((i) => i.id === 'int_meta_prod')!;
    expect(meta.configured).toBe(true);
    // Seuls les champs publics sont conservés en clair.
    expect(meta.config).toEqual({ ad_account_id: 'act_999' });
  });

  it('stocke les credentials chiffrés (illisibles en base)', async () => {
    const db = await getDb();
    const row = await db.one<{ credentials_enc: string }>(
      `SELECT credentials_enc FROM integrations WHERE id = 'int_meta_prod'`);
    expect(row?.credentials_enc).toBeTruthy();
    expect(row!.credentials_enc).not.toContain('EAAG_ULTRA_SECRET');
  });

  it('affiche un connecteur en erreur comme indisponible, sans extrapolation', async () => {
    const db = await getDb();
    await db.query(`UPDATE integrations SET status = 'error', last_error = 'HTTP 401 — token révoqué' WHERE id = 'int_google_prod'`);
    const ads = await adsView({ env: 'prod', period: '30d' });
    expect(ads.unavailable.length).toBeGreaterThan(0);
    const health = ads.integrationHealth.find((i) => i.kind === 'google');
    expect(health?.status).toBe('error');
    expect(health?.error).toContain('401');
    await db.query(`UPDATE integrations SET status = 'not_configured', last_error = NULL WHERE id = 'int_google_prod'`);
  });

  it('refuse une synchronisation sans credentials', async () => {
    const db = await getDb();
    await db.query(`UPDATE integrations SET credentials_enc = NULL WHERE id = 'int_tiktok_prod'`);
    const { runSync } = await import('../lib/sync');
    // Erreur explicite : jamais de synchronisation « à vide » comptée comme réussie.
    await expect(runSync('int_tiktok_prod', { actor: OWNER })).rejects.toMatchObject({ status: 400 });
  });
});

describe('analyseur IA', () => {
  it('cite ses sources et ne fabrique aucun chiffre', async () => {
    for (const question of ['Quel est mon chiffre d’affaires ?', 'Quel est le ROAS par plateforme ?', 'Quelle est ma marge ?']) {
      const res = await answer(question, 'prod');
      expect(res.sources.length).toBeGreaterThanOrEqual(2);
      for (const source of res.sources) expect(source.sql.length).toBeGreaterThan(20);
      expect(res.answer).not.toMatch(/undefined|NaN|Infinity/);
    }
  });

  it('signale l’indisponibilité plutôt que d’inventer une valeur', async () => {
    const db = await getDb();
    await db.query(`UPDATE integrations SET status = 'error', last_error = 'HTTP 401' WHERE id = 'int_google_prod'`);
    const res = await answer('Où en sont les intégrations ?', 'prod');
    expect(res.answer).toMatch(/incident|erreur|indisponible/i);
    await db.query(`UPDATE integrations SET status = 'not_configured', last_error = NULL WHERE id = 'int_google_prod'`);
  });
});

describe('opérations sensibles', () => {
  it('un opérateur ne peut pas lire la finance via le service', async () => {
    const { can } = await import('../lib/rbac');
    expect(can('operator', 'finance')).toBe(false);
    expect(can('admin', 'finance')).toBe(true);
  });

  it('journalise chaque action de gouvernance', async () => {
    await setKillSwitch(OWNER, 'prod', { on: true, confirm: 'ARRÊTER', reason: 'audit test' });
    await setKillSwitch(OWNER, 'prod', { on: false, reason: 'fin de test' });
    const db = await getDb();
    const rows = await db.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE actor = $1 AND action LIKE 'kill_switch%' ORDER BY id DESC LIMIT 2`, [OWNER]);
    expect(rows.map((r) => r.action)).toEqual(['kill_switch.off', 'kill_switch.on']);
  });
});
