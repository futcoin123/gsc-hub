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
import { refreshIfNeeded } from '../src/lib/server/google';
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
    expect(pickConsoles(data, ['A@x.com'])).toEqual([{ email: 'a@x.com', clientId: 'c', clientSecret: 's', refreshToken: 'r' }]);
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
});
