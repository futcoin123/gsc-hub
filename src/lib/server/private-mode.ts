// Скрытый режим (владелица 03.12.2026): под её входом в панель работает и
// другой человек, поэтому скрытые сайты и консоли не привязаны к логину. Их
// видно только после секретной ссылки /p/<секрет>: она ставит этому браузеру
// метку на час. Без метки скрытого сайта нет нигде, и «Найти сайт» отвечает по
// нему так же, как по чужому домену; страницы скрытой консоли (?acc=) — 404.
// В репозитории лежит только SHA-256 секрета: сам секрет знает владелица.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import type { Db } from './db';
import { ensureAuthSecret, getConfigValue, setConfigValue } from './config';

const LINK_HASH = '5ae648f9f15a4984ad471128d71f1a8ff4c89ce6154c91cc1967766aa955ddbb';
const COOKIE = 'gsc_priv';
export const UNLOCK_MS = 60 * 60 * 1000;
const CONNECT_MS = 10 * 60 * 1000;

const sha = (s: string) => createHash('sha256').update(s).digest();

/** Секрет из ссылки верный. */
export function linkOk(token: string): boolean {
  if (!token || token.length > 200) return false;
  return timingSafeEqual(sha(token), Buffer.from(LINK_HASH, 'hex'));
}

const sign = (db: Db, exp: number) => createHmac('sha256', ensureAuthSecret(db)).update(`private-unlock:${exp}`).digest('base64url');

/** Открыть скрытый режим в этом браузере на час. */
export function unlock(db: Db, cookies: Cookies, secure: boolean, now: number = Date.now()): number {
  const exp = now + UNLOCK_MS;
  cookies.set(COOKIE, `${exp}.${sign(db, exp)}`, { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: UNLOCK_MS / 1000 });
  return exp;
}

export function lock(cookies: Cookies): void {
  cookies.delete(COOKIE, { path: '/' });
}

/** До какого времени открыт скрытый режим; null — закрыт. */
export function unlockedUntil(db: Db, cookies: Cookies, now: number = Date.now()): number | null {
  const v = cookies.get(COOKIE) ?? '';
  const i = v.indexOf('.');
  const exp = Number(v.slice(0, i));
  if (i < 1 || !Number.isFinite(exp) || exp <= now || exp > now + UNLOCK_MS) return null;
  const a = Buffer.from(v.slice(i + 1));
  const b = Buffer.from(sign(db, exp));
  return a.length === b.length && timingSafeEqual(a, b) ? exp : null;
}

/** Следующая подключённая консоль (в ближайшие 10 минут) станет скрытой — сразу при подключении. */
export function armPrivateConnect(db: Db, now: number = Date.now()): void {
  setConfigValue(db, 'PRIVATE_CONNECT_UNTIL', String(now + CONNECT_MS));
}

/** Подключение консоли: скрыть ли её (и снять ожидание). */
export function consumePrivateConnect(db: Db, now: number = Date.now()): boolean {
  const until = Number(getConfigValue(db, 'PRIVATE_CONNECT_UNTIL'));
  if (!until) return false;
  setConfigValue(db, 'PRIVATE_CONNECT_UNTIL', '0');
  return until > now;
}
