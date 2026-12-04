#!/usr/bin/env node
// @ts-nocheck — скрипт для запуска руками; данные приходят без схемы.
// Консоли владелицы → src/lib/consoles.enc.json (зашифровано для сервера панели).
//   node scripts/consoles.mjs <файл.json> --hub https://адрес-панели
// Файл: { "consoles": [{ "email", "clientId", "clientSecret", "refreshToken" }] }
// или data.json репозитория консолей с --emails a@x,b@y (берутся только эти почты).
// В зашифрованный файл идут только почта, клиент и токен: без паролей, 2FA и
// Cloudflare. Прочитать его может только сервер (его открытый ключ —
// /key-map/public-key, тот же, что у «Карты ключей FUT»).
import { createCipheriv, createHash, publicEncrypt, randomBytes, constants } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const OUT = fileURLToPath(new URL('../src/lib/consoles.enc.json', import.meta.url));
const fingerprint = (pem) => createHash('sha256').update(pem.trim()).digest('hex').slice(0, 16);

/**
 * Только нужные поля; из data.json — по списку почт.
 * @param {any} input
 * @param {string[] | null} [emails]
 * @returns {{ email: string; clientId: string; clientSecret: string; refreshToken: string; domains: string[] }[]}
 */
export function pickConsoles(input, emails = null) {
  const src = Array.isArray(input?.consoles) ? input.consoles.map((c) => ({ email: c.email, clientId: c.clientId, clientSecret: c.clientSecret, refreshToken: c.refreshToken, domains: c.domains ?? [] }))
    : Array.isArray(input?.googleSearchConsoles) ? input.googleSearchConsoles.map((c) => ({ email: c.login, clientId: c.clientId, clientSecret: c.clientSecret, refreshToken: c.refreshToken, domains: (c.domains ?? []).map((d) => String(d.domain ?? '').trim().toLowerCase()).filter(Boolean) }))
    : [];
  const want = emails ? new Set(emails.map((e) => e.trim().toLowerCase())) : null;
  return src.filter((c) => c.email && c.clientId && c.clientSecret && c.refreshToken && (!want || want.has(String(c.email).toLowerCase())))
    .map((c) => ({ ...c, email: String(c.email).trim().toLowerCase() }));
}

/**
 * RSA-OAEP (SHA-256) прячет ключ AES-256-GCM. hash — от шифротекста, не от ключей.
 * @param {{ email: string; clientId: string; clientSecret: string; refreshToken: string; domains?: string[] }[]} consoles
 * @param {string} publicKeyPem
 */
export function encryptConsoles(consoles, publicKeyPem) {
  const plain = Buffer.from(JSON.stringify({ consoles }), 'utf8');
  const aes = randomBytes(32);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', aes, iv);
  const data = Buffer.concat([c.update(plain), c.final()]);
  const key = publicEncrypt({ key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aes);
  return {
    v: 1,
    hash: createHash('sha256').update(data).digest('hex'),
    pub: fingerprint(publicKeyPem),
    key: key.toString('base64'),
    iv: iv.toString('base64'),
    tag: c.getAuthTag().toString('base64'),
    data: data.toString('base64')
  };
}

async function main(argv) {
  const file = argv.find((a) => !a.startsWith('--') && !/^https?:/.test(a) && !a.includes('@'));
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const hub = (opt('--hub') ?? process.env.HUB_URL ?? '').replace(/\/+$/, '');
  const emails = opt('--emails')?.split(',').filter(Boolean) ?? null;
  if (!file || !hub) {
    console.error('Запуск: node scripts/consoles.mjs <файл.json> --hub https://адрес-панели [--emails a@x,b@y]');
    process.exit(2);
  }
  const consoles = pickConsoles(JSON.parse(readFileSync(file, 'utf8')), emails);
  if (!consoles.length) throw new Error('В файле нет консолей с почтой, клиентом и токеном');
  const res = await fetch(`${hub}/key-map/public-key`);
  if (!res.ok) throw new Error(`Панель не отдала открытый ключ: HTTP ${res.status}`);
  const { publicKey } = await res.json();
  writeFileSync(OUT, JSON.stringify(encryptConsoles(consoles, publicKey)) + '\n');
  console.log(`Записано: ${OUT}. Консолей: ${consoles.length}, сайтов: ${consoles.reduce((a, c) => a + c.domains.length, 0)}.`);
  for (const c of consoles) console.log(`  ${c.email}: ${c.domains.join(', ')}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
