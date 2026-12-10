import { handleWebhook, envForWebhook, type Provider } from '@/lib/webhooks';
import { json } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Webhook shopify : signature vérifiée avant tout effet de bord. */
async function handler(request: Request) {
  const outcome = await handleWebhook(envForWebhook(new URL(request.url)), 'shopify' as Provider, request);
  return json(outcome.body, { status: outcome.status });
}

export async function POST(request: Request) {
  return handler(request);
}
