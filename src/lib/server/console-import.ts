// Консоли из репозитория консолей владелицы (seo-rules-google-search-console/
// rules → data.json; просьба 03.12.2026: «добавь консоль и привяжи её 7 сайтов»).
// У каждой консоли там свой OAuth-клиент Google и токен — панель обновляет токен
// этим клиентом (google_accounts.client_id/client_secret). Ключи лежат в
// репозитории панели зашифрованными открытым ключом сервера, как «Карта ключей
// FUT» (scripts/consoles.mjs → src/lib/consoles.enc.json): репозиторий открыт
// всем, прочитать файл может только этот сервер. Пароли, 2FA и Cloudflare в
// файл не попадают — только почта, клиент и токен.
//
// При запуске: новый файл (другой hash) — консоли с такой почтой обновляются на
// месте (без второй копии), новые добавляются и сразу отмечаются у каждого
// пользователя в «Консоли». Тот же файл повторно не применяется: удалённую в
// панели консоль перезапуск не вернёт. Сайты консоли из репозитория
// (domains) панель берёт только из неё: копия того же домена в другой консоли
// панели (подключённой раньше кнопкой) не показывается — без повторов и без
// удаления старых консолей (assignedHosts, listSitesForAccount).
import type { Db } from './db';
import bundled from '$lib/consoles.enc.json';
import { decryptKeyMap, type EncryptedMap } from './key-map';
import { getConfigValue, setConfigValue } from './config';
import { gscCacheInvalidate } from './gsc-cache';
import type { AccountRow } from './accounts';

export interface ImportedConsole {
  email: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Сайты этой консоли по репозиторию (домены без www). */
  domains?: string[];
}

const bare = (h: string) => String(h).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^sc-domain:/, '').split('/')[0].replace(/^www\./, '').replace(/\.$/, '');

/** Домен → консоль, из которой его брать (только существующие консоли). */
export function assignedHosts(db: Db): Map<string, string> {
  const rows = db.prepare('SELECT d.host, d.account_id FROM console_domains d JOIN google_accounts a ON a.id = d.account_id').all() as { host: string; account_id: string }[];
  return new Map(rows.map((r) => [r.host, r.account_id]));
}

const SCOPE = 'https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/siteverification';

/** Применить файл консолей. Сколько консолей добавлено или обновлено; null — файл не для этого сервера. */
export function importConsoles(db: Db, enc: EncryptedMap, now: number = Date.now()): number | null {
  if (!enc?.data || !enc.hash) return null;
  if (getConfigValue(db, 'CONSOLES_HASH') === enc.hash) return 0;
  let plain: { consoles?: ImportedConsole[] } | null;
  try {
    plain = decryptKeyMap(db, enc) as unknown as { consoles?: ImportedConsole[] } | null;
  } catch {
    return null;
  }
  if (!plain || !Array.isArray(plain.consoles)) return null;
  const ok = plain.consoles.filter((c) => c && /@/.test(c.email ?? '') && c.clientId && c.clientSecret && c.refreshToken);
  const ids: string[] = [];
  db.transaction(() => {
    const sec = Math.floor(now / 1000);
    for (const c of ok) {
      const email = c.email.trim().toLowerCase();
      const had = db.prepare('SELECT id FROM google_accounts WHERE lower(email) = ?').get(email) as { id: string } | undefined;
      if (had) {
        db.prepare(
          `UPDATE google_accounts SET client_id = ?, client_secret = ?, refresh_token = ?, access_token = '', expires_at = 0,
             scope = ?, status = 'active', last_error = NULL, connected_at = ?, status_at = ? WHERE id = ?`
        ).run(c.clientId, c.clientSecret, c.refreshToken, SCOPE, sec, sec, had.id);
        ids.push(had.id);
      } else {
        const id = `imp:${email}`;
        db.prepare(
          `INSERT INTO google_accounts (id, email, label, access_token, refresh_token, expires_at, scope, status, last_error, added_at, owner_id, connected_at, status_at, client_id, client_secret)
           VALUES (?, ?, NULL, '', ?, 0, ?, 'active', NULL, ?, NULL, ?, ?, ?, ?)`
        ).run(id, email, c.refreshToken, SCOPE, sec, sec, sec, c.clientId, c.clientSecret);
        ids.push(id);
      }
      // Сайты консоли по репозиторию: брать их только отсюда.
      const id = ids[ids.length - 1];
      db.prepare('DELETE FROM console_domains WHERE account_id = ?').run(id);
      const put = db.prepare('INSERT OR REPLACE INTO console_domains (host, account_id) VALUES (?, ?)');
      for (const d of Array.isArray(c.domains) ? c.domains : []) {
        const h = bare(d);
        if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) put.run(h, id);
      }
    }
    // У кого в «Консоли» уже свой выбор — новая консоль в нём сразу отмечена.
    const rows = db.prepare("SELECT user_id, value FROM user_selection WHERE kind = 'accounts'").all() as { user_id: string; value: string }[];
    for (const r of rows) {
      let list: string[] = [];
      try {
        const v = JSON.parse(r.value);
        if (Array.isArray(v)) list = v.filter((x): x is string => typeof x === 'string');
      } catch {
        /* битый выбор — перепишем */
      }
      const next = [...new Set([...list, ...ids])];
      db.prepare("UPDATE user_selection SET value = ?, updated_at = ? WHERE user_id = ? AND kind = 'accounts'").run(JSON.stringify(next), now, r.user_id);
    }
    setConfigValue(db, 'CONSOLES_HASH', enc.hash!);
  })();
  for (const id of ids) gscCacheInvalidate(`sites:${id}`);
  return ids.length;
}

/**
 * Старые консоли — подключённые кнопкой «Connect», без своего клиента — удалить
 * (владелица 04.12.2026: «старые консоли можешь удалить, только сайты не
 * удаляй»). Удаляется только консоль, все сайты которой уже есть в консолях из
 * репозитория: ни один сайт из панели не пропадает. Консоль хоть с одним своим
 * сайтом (в том числе скрытым) остаётся; не ответил Google — остаётся до
 * следующего запуска. Скрытые консоли не трогаем. Покупки, группы и счётчик к
 * консолям не привязаны. После полной проверки больше не запускается: новая
 * консоль, подключённая кнопкой потом, остаётся.
 */
export async function removeOldConsoles(
  db: Db,
  listSites: (db: Db, acc: AccountRow) => Promise<{ siteUrl: string; permissionLevel: string }[]>
): Promise<{ removed: string[]; kept: { email: string; own: string[] }[] }> {
  const out = { removed: [] as string[], kept: [] as { email: string; own: string[] }[] };
  if (getConfigValue(db, 'OLD_CONSOLES_REMOVED')) return out;
  const repo = (db.prepare('SELECT COUNT(*) AS n FROM google_accounts WHERE client_id IS NOT NULL').get() as { n: number }).n;
  if (!repo) return out;
  const assigned = assignedHosts(db);
  const old = db.prepare('SELECT * FROM google_accounts WHERE client_id IS NULL AND is_private = 0').all() as AccountRow[];
  let unsure = false;
  for (const acc of old) {
    let sites: { siteUrl: string; permissionLevel: string }[];
    try {
      sites = await listSites(db, acc);
    } catch {
      unsure = true;
      out.kept.push({ email: acc.email, own: ['(Google не ответил)'] });
      continue;
    }
    const own = [...new Set(sites.filter((x) => x.permissionLevel !== 'siteUnverifiedUser').map((x) => bare(x.siteUrl)))].filter((h) => !assigned.has(h));
    if (own.length) {
      out.kept.push({ email: acc.email, own });
      continue;
    }
    db.prepare('DELETE FROM google_accounts WHERE id = ?').run(acc.id);
    gscCacheInvalidate(`sites:${acc.id}`);
    out.removed.push(acc.email);
  }
  if (!unsure) setConfigValue(db, 'OLD_CONSOLES_REMOVED', String(Date.now()));
  return out;
}

const synced = new WeakSet<Db>();
/** Один раз за запуск сервера: консоли из репозитория → база. */
export function syncConsoles(db: Db, enc: EncryptedMap = bundled as EncryptedMap): number | null {
  if (synced.has(db)) return 0;
  synced.add(db);
  return importConsoles(db, enc);
}
