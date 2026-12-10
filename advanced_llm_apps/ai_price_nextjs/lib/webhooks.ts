/**
 * Réception des webhooks fournisseurs.
 *
 * Principe : **on ne croit jamais un payload non signé**. Chaque requête est
 * vérifiée avec le secret déclaré dans l'intégration (chiffré en base), le
 * résultat est consigné dans `webhook_events`, puis un déclencheur interne
 * (workflow, synchronisation ciblée) est exécuté. Un webhook invalide renvoie
 * 401 et ne modifie aucune donnée métier.
 */
import { getDb } from './db';
import { hmac, safeEqual } from './crypto';
import { open } from './crypto';
import { runSync } from './sync';
import type { IntegrationRow } from './sync';

export type Provider = 'shopify' | 'meta' | 'tiktok' | 'google';

interface VerifyInput {
  provider: Provider;
  rawBody: string;
  headers: Headers;
}

/** Vérification de signature, normalisée par fournisseur. */
export async function verifyWebhook(env: string, input: VerifyInput): Promise<{ ok: boolean; reason: string; integration?: IntegrationRow }> {
  const db = await getDb();
  const integration = await db.one<IntegrationRow>(
    `SELECT * FROM integrations WHERE env = $1 AND kind = $2 AND credentials_enc IS NOT NULL ORDER BY name LIMIT 1`,
    [env, input.provider]);
  if (!integration) return { ok: false, reason: `aucune intégration ${input.provider} configurée pour cet environnement` };

  let secrets: Record<string, string>;
  try {
    secrets = open(integration.credentials_enc!);
  } catch {
    return { ok: false, reason: 'credentials illisibles : clé de chiffrement changée ?', integration };
  }

  const { headers, rawBody } = input;
  switch (input.provider) {
    case 'shopify': {
      const secret = secrets.webhook_secret;
      if (!secret) return { ok: false, reason: 'secret webhook Shopify absent', integration };
      const provided = headers.get('x-shopify-hmac-sha256') ?? '';
      const expected = hmac(secret, rawBody);
      return safeEqual(expected, provided)
        ? { ok: true, reason: 'signature X-Shopify-Hmac-Sha256 valide', integration }
        : { ok: false, reason: 'signature Shopify invalide', integration };
    }
    case 'meta': {
      const secret = secrets.app_secret;
      if (!secret) return { ok: false, reason: 'app secret Meta absent', integration };
      const provided = (headers.get('x-hub-signature-256') ?? '').replace(/^sha256=/, '');
      const expected = hmac(secret, rawBody);
      return safeEqual(expected, provided)
        ? { ok: true, reason: 'signature X-Hub-Signature-256 valide', integration }
        : { ok: false, reason: 'signature Meta invalide', integration };
    }
    case 'tiktok': {
      // TikTok Business signe avec un secret partagé dans l'en-tête Authorization.
      const secret = secrets.webhook_secret ?? secrets.secret;
      if (!secret) return { ok: false, reason: 'secret webhook TikTok absent', integration };
      const provided = headers.get('authorization') ?? '';
      return safeEqual(hmac(secret, rawBody), provided)
        ? { ok: true, reason: 'signature TikTok valide', integration }
        : { ok: false, reason: 'signature TikTok invalide', integration };
    }
    case 'google': {
      // Google Ads n'envoie pas de signature : on exige un jeton partagé en en-tête.
      const secret = secrets.webhook_token;
      if (!secret) return { ok: false, reason: 'jeton webhook Google absent', integration };
      const provided = headers.get('x-aiprice-token') ?? '';
      return safeEqual(secret, provided)
        ? { ok: true, reason: 'jeton partagé valide', integration }
        : { ok: false, reason: 'jeton Google invalide', integration };
    }
    default:
      return { ok: false, reason: 'fournisseur inconnu' };
  }
}

export interface WebhookOutcome {
  status: number;
  body: Record<string, unknown>;
}

/** Traite un webhook : vérification, journalisation, synchronisation ciblée. */
export async function handleWebhook(
  env: string,
  provider: Provider,
  request: Request,
): Promise<WebhookOutcome> {
  const rawBody = await request.text();
  const headers = request.headers;
  const db = await getDb();

  // Meta exige une réponse immédiate au défi de vérification (hub.challenge).
  const challenge = new URL(request.url).searchParams.get('hub.challenge');
  if (provider === 'meta' && challenge && request.method === 'GET') {
    const token = new URL(request.url).searchParams.get('hub.verify_token');
    const integration = await db.one<IntegrationRow>(
      `SELECT * FROM integrations WHERE env = $1 AND kind = 'meta' AND credentials_enc IS NOT NULL LIMIT 1`, [env]);
    if (!integration) return { status: 403, body: { error: 'intégration Meta absente' } };
    const secrets = open(integration.credentials_enc!);
    if (!safeEqual(secrets.verify_token ?? '', token ?? '')) return { status: 403, body: { error: 'jeton de vérification invalide' } };
    return { status: 200, body: { challenge } };
  }

  const check = await verifyWebhook(env, { provider, rawBody, headers });
  const externalId = headers.get('x-shopify-event-id') ?? headers.get('x-meta-event-id') ?? null;
  const topic = headers.get('x-shopify-topic') ?? headers.get('x-meta-topic') ?? null;

  if (!check.ok) {
    await db.query(
      `INSERT INTO webhook_events (env, provider, topic, external_id, signature_ok, processed, detail)
       VALUES ($1,$2,$3,$4,false,false,$5)`, [env, provider, topic, externalId, check.reason]);
    return { status: 401, body: { error: check.reason } };
  }

  // Idempotence : un évènement déjà traité n'est pas rejoué.
  if (externalId) {
    const seen = await db.one<{ id: number }>(
      `SELECT id FROM webhook_events WHERE provider = $1 AND external_id = $2 AND signature_ok LIMIT 1`,
      [provider, externalId]);
    if (seen) {
      await db.query(
        `INSERT INTO webhook_events (env, provider, topic, external_id, signature_ok, processed, detail)
         VALUES ($1,$2,$3,$4,true,false,'doublon ignoré')`, [env, provider, topic, externalId]);
      return { status: 200, body: { ok: true, duplicate: true } };
    }
  }

  // Un webhook valide déclenche une synchronisation réelle de l'intégration.
  let sync: unknown = null;
  if (check.integration) {
    try {
      sync = await runSync(check.integration.id, { actor: 'webhook' });
    } catch (err) {
      sync = { ok: false, error: err instanceof Error ? err.message : 'erreur de synchronisation' };
    }
  }
  await db.query(
    `INSERT INTO webhook_events (env, provider, topic, external_id, signature_ok, processed, detail)
     VALUES ($1,$2,$3,$4,true,true,$5)`,
    [env, provider, topic, externalId, JSON.stringify(sync).slice(0, 500)]);
  return { status: 200, body: { ok: true, provider, sync } };
}

export function envForWebhook(url: URL): string {
  const env = url.searchParams.get('env');
  return env === 'sim' ? 'sim' : 'prod';
}
