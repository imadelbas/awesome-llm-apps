/**
 * Connecteurs de notification : Slack (Bot API) et SMTP (via API HTTP Resend
 * ou webhook interne). Ils n'ont pas de `pull` : ce sont des canaux sortants
 * utilisés par les workflows et les alertes d'intégration.
 */
import { Connector, ConnectorError, Secrets, TestResult, callJson } from './types';

export const slackConnector: Connector = {
  kind: 'slack',
  label: 'Slack (Bot API)',
  fields: [
    { name: 'channel', label: 'Canal', required: true, placeholder: '#ops-aiprice' },
    { name: 'bot_token', label: 'Bot token', secret: true, required: true, placeholder: 'xoxb-…', help: 'Scopes : chat:write' },
  ],
  async test(_cfg, secrets, ctx): Promise<TestResult> {
    const http = ctx.http ?? fetch;
    if (!secrets.bot_token) return { ok: false, message: 'bot_token manquant', latencyMs: 0 };
    try {
      const { data, latencyMs } = await callJson(http, 'https://slack.com/api/auth.test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secrets.bot_token}` },
      });
      const body = data as { ok?: boolean; team?: string; error?: string };
      return { ok: Boolean(body.ok), message: body.ok ? `Connecté à l'espace ${body.team}` : `Slack : ${body.error}`, latencyMs };
    } catch (err) {
      return { ok: false, message: (err as Error).message, latencyMs: 0 };
    }
  },
  async pull() {
    throw new ConnectorError('Slack est un canal sortant uniquement', 400);
  },
  async push(cfg, secrets, payload, ctx) {
    const http = ctx.http ?? fetch;
    const channel = String(cfg.channel ?? '');
    if (!secrets.bot_token) throw new ConnectorError('bot_token manquant', 400);
    const { data } = await callJson(http, 'https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secrets.bot_token}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ channel, text: String(payload.text ?? '(message vide)') }),
    });
    const body = data as { ok?: boolean; error?: string };
    if (!body.ok) throw new ConnectorError(`Slack : ${body.error ?? 'échec inconnu'}`, 502);
    return { ok: true, message: `Message envoyé dans ${channel || 'le canal configuré'}` };
  },
};

export const smtpConnector: Connector = {
  kind: 'smtp',
  label: 'E-mail transactionnel',
  fields: [
    { name: 'from', label: 'Expéditeur', required: true, placeholder: 'no-reply@aiprice.io' },
    { name: 'api_base', label: 'Base API HTTP', placeholder: 'https://api.resend.com', help: 'Tout fournisseur exposant POST /emails' },
    { name: 'api_key', label: 'Clé API', secret: true, required: true },
  ],
  async test(_cfg, secrets, ctx): Promise<TestResult> {
    const http = ctx.http ?? fetch;
    const started = Date.now();
    if (!secrets.api_key) return { ok: false, message: 'api_key manquante', latencyMs: 0 };
    try {
      const { data } = await callJson(http, 'https://api.resend.com/domains', { headers: { Authorization: `Bearer ${secrets.api_key}` } });
      const list = (data as { data?: unknown[] }).data;
      return { ok: true, message: `Clé e-mail valide (${list?.length ?? 0} domaine(s))`, latencyMs: Date.now() - started };
    } catch (err) {
      return { ok: false, message: (err as Error).message, latencyMs: 0 };
    }
  },
  async pull() {
    throw new ConnectorError('le connecteur e-mail est sortant uniquement', 400);
  },
  async push(cfg, secrets, payload, ctx) {
    const http = ctx.http ?? fetch;
    const base = String(cfg.api_base ?? 'https://api.resend.com');
    const { data } = await callJson(http, `${base}/emails`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secrets.api_key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: String(cfg.from ?? 'no-reply@aiprice.io'),
        to: Array.isArray(payload.to) ? payload.to : [String(payload.to ?? '')],
        subject: String(payload.subject ?? 'AiPrice'),
        html: String(payload.html ?? payload.text ?? ''),
      }),
    });
    return { ok: true, message: 'E-mail accepté par le fournisseur', response: data };
  },
};

export const chatConnectors = [slackConnector, smtpConnector];

/** Anti-SSRF : seules les URL publiques HTTPS sont acceptées pour un webhook interne. */
export function assertPublicHttps(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ConnectorError('URL invalide', 400);
  }
  if (url.protocol !== 'https:') throw new ConnectorError('HTTPS requis pour les webhooks', 400);
  const host = url.hostname;
  const privateHost = host === 'localhost' || host.endsWith('.internal') || host.endsWith('.local')
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
    || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) || host === '0.0.0.0' || host === '[::1]';
  if (privateHost) throw new ConnectorError('adresse privée refusée (SSRF)', 400);
  return url;
}
