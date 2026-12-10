/** Registre des connecteurs disponibles, indexé par `kind`. */
import { Connector } from './types';
import { shopifyConnector } from './shopify';
import { metaConnector } from './meta';
import { tiktokConnector } from './tiktok';
import { googleAdsConnector } from './google-ads';
import { chatConnectors } from './chat';

export const connectors: Record<string, Connector> = Object.fromEntries(
  [shopifyConnector, metaConnector, tiktokConnector, googleAdsConnector, ...chatConnectors].map((c) => [c.kind, c]),
);

export function getConnector(kind: string): Connector {
  const c = connectors[kind];
  if (!c) throw new Error(`connecteur inconnu : ${kind}`);
  return c;
}

export const SYNCABLE: string[] = ['shopify', 'meta', 'tiktok', 'google'];

export function connectorCatalog() {
  return Object.values(connectors).map((c) => ({
    kind: c.kind, label: c.label,
    fields: c.fields,
    capabilities: {
      test: true,
      pull: SYNCABLE.includes(c.kind),
      push: typeof c.push === 'function',
    },
  }));
}
