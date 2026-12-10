/**
 * Chiffrement des credentials d'intégration.
 *
 * AES-256-GCM via `node:crypto` ; la clé provient de `AIPRICE_SECRET_KEY`
 * (32 octets en base64 ou hexadécimal). En développement, une clé est générée
 * et persistée dans `.data/secret.key` — jamais commitée.
 *
 * Un secret ne sort jamais du serveur : l'API renvoie uniquement les champs
 * `config` publics et des marqueurs `has_token` / `token_hint`.
 */
import crypto from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.AIPRICE_DATA_DIR || path.join(process.cwd(), '.data');
const KEY_FILE = path.join(DATA_DIR, 'secret.key');

export function encryptionKey(): Buffer {
  const raw = process.env.AIPRICE_SECRET_KEY;
  if (raw) {
    const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (buf.length !== 32) throw new Error('AIPRICE_SECRET_KEY doit faire 32 octets (base64 ou hex)');
    return buf;
  }
  if (existsSync(KEY_FILE)) return Buffer.from(readFileSync(KEY_FILE, 'utf8').trim(), 'base64');
  const key = crypto.randomBytes(32);
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(KEY_FILE, key.toString('base64'), { mode: 0o600 });
  return key;
}

export interface Sealed {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

export function seal(plaintext: string, aad = 'aiprice'): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const sealed: Sealed = { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  return Buffer.from(JSON.stringify(sealed), 'utf8').toString('base64');
}

export function open(sealedStr: string, aad = 'aiprice'): Record<string, string> {
  const sealed = JSON.parse(Buffer.from(sealedStr, 'base64').toString('utf8')) as Sealed;
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(sealed.iv, 'base64'));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as Record<string, string>;
}

/** Empreinte non réversible pour afficher « token …3f9a » sans le révéler. */
export function hint(secret: string): string {
  const h = crypto.createHash('sha256').update(secret).digest('hex');
  return h.slice(0, 4) + '…' + h.slice(-4);
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function hmac(secret: string, body: string): string {
  return crypto.createHmac('sha256', secret).update(body, 'utf8').digest('base64');
}
