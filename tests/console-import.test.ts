// Консоли из репозитория консолей: зашифрованы для сервера, у каждой свой
// OAuth-клиент — токен обновляется им.
import { beforeEach, afterEach, it, expect, vi, describe } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../src/lib/server/db';
import { keyMapPublicInfo } from '../src/lib/server/key-map';
import { importConsoles } from '../src/lib/server/console-import';
import { listAccounts, upsertAccount, getAccount } from '../src/lib/server/accounts';
import { refreshIfNeeded, listSitesForAccount } from '../src/lib/server/google';
import { assignedHosts, removeOldConsoles } from '../src/lib/server/console-import';
import { listPrivateAccounts, setAccountPrivate } from '../src/lib/server/accounts';
import { setUserAccounts, userAccounts } from '../src/lib/server/user-selection';
import { encryptConsoles, pickConsoles } from '../scripts/consoles.mjs';

let db: Db;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gsc-cons-'));
  db = openDb(join(dir, 't.db'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const C = { email: 'Console1@Example.com', clientId: 'cid-1.apps.googleusercontent.com', clientSecret: 'GOCSPX-one', refreshToken: '1//rt-one' };

describe('консоли из репозитория', () => {
  it('из data.json — только почта, клиент и токен, по списку почт', () => {
    const data = { googleSearchConsoles: [{ login: 'a@x.com', password: 'p', twoFactor: 'u', clientId: 'c', clientSecret: 's', refreshToken: 'r', domains: [{ domain: 'a.de' }] }, { login: 'b@x.com', clientId: 'c2', clientSecret: 's2', refreshToken: 'r2' }] };
    expect(pickConsoles(data, ['A@x.com'])).toEqual([{ email: 'a@x.com', clientId: 'c', clientSecret: 's', refreshToken: 'r', domains: ['a.de'] }]);
  });

  it('добавляет консоль со своим клиентом, отмечает её у пользователей, токен обновляет её клиентом', async () => {
    const enc = encryptConsoles([C], keyMapPublicInfo(db).publicKey);
    expect(JSON.stringify(enc)).not.toContain('rt-one');
    setUserAccounts(db, 'u1', ['old-acc']);
    expect(importConsoles(db, enc)).toBe(1);
    const acc = getAccount(db, 'imp:console1@example.com')!;
    expect(acc).toMatchObject({ email: 'console1@example.com', client_id: C.clientId, client_secret: C.clientSecret, refresh_token: C.refreshToken, status: 'active', is_private: 0 });
    expect(listAccounts(db).map((a) => a.id)).toContain(acc.id);
    expect([...userAccounts(db, 'u1')!].sort()).toEqual(['imp:console1@example.com', 'old-acc']);
    // Тот же файл ещё раз — ничего не меняет (удалённая консоль не вернётся).
    expect(importConsoles(db, enc)).toBe(0);
    let sent = '';
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => ((sent = String(init.body)), new Response(JSON.stringify({ access_token: 'at', expires_in: 3600 }))));
    expect(await refreshIfNeeded(db, acc)).toBe('at');
    expect(new URLSearchParams(sent).get('client_id')).toBe(C.clientId);
    expect(new URLSearchParams(sent).get('client_secret')).toBe(C.clientSecret);
  });

  it('консоль с той же почтой уже была (подключена кнопкой) — обновляется на месте, без второй копии', () => {
    upsertAccount(db, { id: 'google-sub-1', email: 'console1@example.com', access_token: 'a', refresh_token: 'old', expires_at: 1, scope: 'webmasters' });
    expect(importConsoles(db, encryptConsoles([C], keyMapPublicInfo(db).publicKey))).toBe(1);
    expect(listAccounts(db).map((a) => a.id)).toEqual(['google-sub-1']);
    expect(getAccount(db, 'google-sub-1')).toMatchObject({ refresh_token: C.refreshToken, client_id: C.clientId, expires_at: 0 });
  });

  it('файл для другого сервера — не применяется', () => {
    const other = openDb(join(dir, 'other.db'));
    const enc = encryptConsoles([C], keyMapPublicInfo(other).publicKey);
    other.close();
    expect(importConsoles(db, enc)).toBeNull();
    expect(listAccounts(db)).toEqual([]);
  });

  it('сайт из репозитория — только из его консоли: копия в старой консоли не показывается', async () => {
    upsertAccount(db, { id: 'old-btn', email: 'old@example.com', access_token: 'tok-old', refresh_token: 'r', expires_at: 9e9, scope: 'webmasters' });
    const enc = encryptConsoles([{ ...C, domains: ['fccoins.de', 'www.fccoins.nl'] }], keyMapPublicInfo(db).publicKey);
    importConsoles(db, enc);
    expect(Object.fromEntries(assignedHosts(db))).toEqual({ 'fccoins.de': 'imp:console1@example.com', 'fccoins.nl': 'imp:console1@example.com' });
    const entries = (urls: string[]) => ({ siteEntry: urls.map((siteUrl) => ({ siteUrl, permissionLevel: 'siteOwner' })) });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'tok-new', expires_in: 3600 }));
      const auth = new Headers(init?.headers).get('authorization');
      return new Response(JSON.stringify(auth === 'Bearer tok-old' ? entries(['sc-domain:fccoins.de', 'sc-domain:other-old.com']) : entries(['sc-domain:fccoins.de', 'sc-domain:fccoins.nl'])));
    });
    const sites = async (id: string) => (await listSitesForAccount(db, getAccount(db, id)!)).map((s) => s.siteUrl).sort();
    expect(await sites('old-btn')).toEqual(['sc-domain:other-old.com']);
    expect(await sites('imp:console1@example.com')).toEqual(['sc-domain:fccoins.de', 'sc-domain:fccoins.nl']);
  });

  it('старые консоли: удаляется только та, чьи сайты все уже в консолях репозитория; сайты не пропадают', async () => {
    upsertAccount(db, { id: 'old-dup', email: 'dup@example.com', access_token: 'a', refresh_token: 'r', expires_at: 1, scope: 'w' });
    upsertAccount(db, { id: 'old-own', email: 'own@example.com', access_token: 'a', refresh_token: 'r', expires_at: 1, scope: 'w' });
    upsertAccount(db, { id: 'old-err', email: 'err@example.com', access_token: 'a', refresh_token: 'r', expires_at: 1, scope: 'w' });
    upsertAccount(db, { id: 'hidden-1', email: 'hid@example.com', access_token: 'a', refresh_token: 'r', expires_at: 1, scope: 'w' });
    setAccountPrivate(db, 'hidden-1', true);
    const lists: Record<string, string[]> = {
      'old-dup': ['sc-domain:fccoins.de', 'https://www.fccoins.nl/'],
      'old-own': ['sc-domain:fccoins.de', 'sc-domain:only-here.com']
    };
    const lister = async (_db: Db, acc: { id: string }) => {
      if (acc.id === 'old-err') throw new Error('401');
      return (lists[acc.id] ?? []).map((siteUrl) => ({ siteUrl, permissionLevel: 'siteOwner' }));
    };
    // Консолей из репозитория ещё нет — ничего не трогаем.
    expect((await removeOldConsoles(db, lister)).removed).toEqual([]);
    importConsoles(db, encryptConsoles([{ ...C, domains: ['fccoins.de', 'fccoins.nl'] }], keyMapPublicInfo(db).publicKey));
    const r = await removeOldConsoles(db, lister);
    expect(r.removed).toEqual(['dup@example.com']);
    expect(r.kept).toEqual([{ email: 'own@example.com', own: ['only-here.com'] }, { email: 'err@example.com', own: ['(Google не ответил)'] }]);
    expect(listAccounts(db).map((a) => a.id).sort()).toEqual(['imp:console1@example.com', 'old-err', 'old-own']);
    expect(listPrivateAccounts(db).map((a) => a.id)).toEqual(['hidden-1']);
    // Google не ответил — проверка повторится при следующем запуске.
    lists['old-err'] = ['sc-domain:fccoins.nl'];
    const again = async (d: Db, acc: { id: string }) => (lists[acc.id] ?? []).map((siteUrl) => ({ siteUrl, permissionLevel: 'siteOwner' }));
    expect((await removeOldConsoles(db, again)).removed).toEqual(['err@example.com']);
    // После полной проверки — больше не запускается.
    upsertAccount(db, { id: 'new-btn', email: 'new@example.com', access_token: 'a', refresh_token: 'r', expires_at: 1, scope: 'w' });
    expect((await removeOldConsoles(db, again)).removed).toEqual([]);
  });
});
