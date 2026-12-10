import { handleWebhook, envForWebhook, type Provider } from '@/lib/webhooks';
import { json } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Webhook Meta : GET = défi de vérification, POST = évènement signé. */
async function handler(request: Request) {
  const outcome = await handleWebhook(envForWebhook(new URL(request.url)), 'meta' as Provider, request);
  return json(outcome.body, { status: outcome.status });
}

export async function GET(request: Request) {
  return handler(request);
}

export async function POST(request: Request) {
  return handler(request);
}
