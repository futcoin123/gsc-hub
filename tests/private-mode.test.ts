// Скрытый режим: секретная ссылка, метка браузера на час, скрытые консоли.
import { beforeEach, afterEach, it, expect, describe } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../src/lib/server/db';
import { linkOk, unlock, unlockedUntil, lock, armPrivateConnect, consumePrivateConnect, UNLOCK_MS } from '../src/lib/server/private-mode';
import { upsertAccount, listAccounts, listPrivateAccounts, isPrivateAccount, setAccountPrivate } from '../src/lib/server/accounts';

let db: Db;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gsc-priv-'));
  db = openDb(join(dir, 't.db'));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function jar() {
  const m = new Map<string, string>();
  return {
    get: (k: string) => m.get(k),
    set: (k: string, v: string) => void m.set(k, v),
    delete: (k: string) => void m.delete(k),
    raw: m
  } as unknown as import('@sveltejs/kit').Cookies & { raw: Map<string, string> };
}

describe('секретная ссылка и метка браузера', () => {
  it('чужой секрет не подходит', () => {
    for (const t of ['', 'x', 'a'.repeat(32), 'a'.repeat(500)]) expect(linkOk(t)).toBe(false);
  });

  it('метка на час: работает, истекает, подделку не принимает, «Закрыть» снимает', () => {
    const c = jar();
    const now = Date.UTC(2026, 11, 3, 10, 0);
    expect(unlockedUntil(db, c, now)).toBeNull();
    const exp = unlock(db, c, true, now);
    expect(exp).toBe(now + UNLOCK_MS);
    expect(unlockedUntil(db, c, now + 30 * 60_000)).toBe(exp);
    expect(unlockedUntil(db, c, exp + 1)).toBeNull();
    // Подделка: срок продлили, подпись старая.
    const [, sig] = c.raw.get('gsc_priv')!.split('.');
    c.raw.set('gsc_priv', `${exp + 10_000}.${sig}`);
    expect(unlockedUntil(db, c, now)).toBeNull();
    unlock(db, c, true, now);
    lock(c);
    expect(unlockedUntil(db, c, now)).toBeNull();
  });
});

describe('скрытые консоли', () => {
  const acc = (id: string) => upsertAccount(db, { id, email: `${id}@example.com`, access_token: 'a', refresh_token: 'r', expires_at: 0, scope: 'webmasters' });

  it('скрытой консоли нет ни в одном списке — только в списке скрытых', () => {
    acc('pub');
    acc('priv');
    setAccountPrivate(db, 'priv', true);
    expect(listAccounts(db).map((a) => a.id)).toEqual(['pub']);
    expect(listPrivateAccounts(db).map((a) => a.id)).toEqual(['priv']);
    expect(isPrivateAccount(db, 'priv')).toBe(true);
    expect(isPrivateAccount(db, 'pub')).toBe(false);
    // Переподключение не делает её обычной.
    acc('priv');
    expect(isPrivateAccount(db, 'priv')).toBe(true);
    setAccountPrivate(db, 'priv', false);
    expect(listAccounts(db).map((a) => a.id).sort()).toEqual(['priv', 'pub']);
  });

  it('«Подключить скрытую консоль»: ждёт 10 минут и срабатывает один раз', () => {
    const now = Date.now();
    expect(consumePrivateConnect(db, now)).toBe(false);
    armPrivateConnect(db, now);
    expect(consumePrivateConnect(db, now + 60_000)).toBe(true);
    expect(consumePrivateConnect(db, now + 61_000)).toBe(false);
    armPrivateConnect(db, now);
    expect(consumePrivateConnect(db, now + 11 * 60_000)).toBe(false);
  });
});
