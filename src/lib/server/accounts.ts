import type { Db } from './db';
import { currentUserId, setUserAccounts, userAccounts } from './user-selection';

export type AccountStatus = 'active' | 'revoked' | 'error';

export interface AccountRow {
  id: string; email: string; label: string | null;
  access_token: string; refresh_token: string; expires_at: number;
  scope: string; status: AccountStatus; last_error: string | null;
  added_at: number; owner_id: string | null;
  /** Когда консоль подключили в последний раз и когда сменился статус (секунды). */
  connected_at: number | null; status_at: number | null;
  /** 1 — консоль участвует в отчётах, 0 — выключена галочкой «Использовать». */
  in_use: number;
  /** 1 — скрытая консоль: нет ни в одном списке и отчёте (private-mode.ts). */
  is_private: number;
  /** Свой OAuth-клиент консоли (console-import.ts); null — общий клиент панели. */
  client_id: string | null;
  client_secret: string | null;
}

export interface UpsertInput {
  id: string;
  email: string;
  access_token: string;
  refresh_token: string;
  expires_at: number;
  scope: string;
  owner_id?: string | null;
}

export function upsertAccount(db: Db, a: UpsertInput): void {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(
    `
    INSERT INTO google_accounts
      (id, email, label, access_token, refresh_token, expires_at, scope, status, last_error, added_at, owner_id, connected_at, status_at)
    VALUES
      (@id, @email, NULL, @access_token, @refresh_token, @expires_at, @scope, 'active', NULL, @added_at, @owner_id, @added_at, @added_at)
    ON CONFLICT(id) DO UPDATE SET
      email = excluded.email,
      access_token = excluded.access_token,
      refresh_token = excluded.refresh_token,
      expires_at = excluded.expires_at,
      scope = excluded.scope,
      status = 'active',
      last_error = NULL,
      connected_at = excluded.connected_at,
      status_at = excluded.status_at
    `
  ).run({ ...a, owner_id: a.owner_id ?? null, added_at: now });
}

/** Консоли панели. Скрытые (is_private) — нигде: ни в списке консолей, ни в шапке, ни в отчётах. */
export function listAccounts(db: Db, ownerId?: string): AccountRow[] {
  const rows = ownerId
    ? (db.prepare('SELECT * FROM google_accounts WHERE owner_id = ? AND is_private = 0 ORDER BY added_at ASC, rowid ASC').all(ownerId) as AccountRow[])
    : (db.prepare('SELECT * FROM google_accounts WHERE is_private = 0 ORDER BY added_at ASC, rowid ASC').all() as AccountRow[]);
  // Галочка «Использовать» — своя у каждого вошедшего пользователя.
  const mine = userAccounts(db);
  return mine ? rows.map((a) => ({ ...a, in_use: mine.has(a.id) ? 1 : 0 })) : rows;
}

/**
 * Консоли, из которых строятся отчёты: не отозванные (см. isUsableAccount) и не
 * выключенные галочкой «Использовать».
 * Страница Accounts по-прежнему показывает все.
 */
export function listReportAccounts(db: Db): AccountRow[] {
  // Галочки консолей действуют всегда. Выбранная в шапке группа сайтов
  // только сужает список сайтов внутри отмеченных консолей.
  return listAccounts(db).filter((a) => isUsableAccount(a) && a.in_use !== 0);
}

/**
 * С консолью можно работать, если доступ не отозван. Временная ошибка Google
 * (status 'error': перегрузка, сбой сети) консоль из отчётов не убирает:
 * запросы к ней повторяются, и первый удачный возвращает её в 'active'.
 * Раньше одна ночная ошибка выключала консоль насовсем — её сайты пропадали
 * из отчётов, а события счётчика с них не принимались.
 */
export function isUsableAccount(a: Pick<AccountRow, 'status'>): boolean {
  return a.status !== 'revoked';
}

/** Включить или выключить одну консоль. */
export function setAccountInUse(db: Db, id: string, inUse: boolean): void {
  const uid = currentUserId();
  if (uid) {
    const on = new Set(listAccounts(db).filter((a) => a.in_use !== 0).map((a) => a.id));
    if (inUse) on.add(id);
    else on.delete(id);
    setUserAccounts(db, uid, on);
    return;
  }
  db.prepare('UPDATE google_accounts SET in_use = ? WHERE id = ?').run(inUse ? 1 : 0, id);
}

/** Оставить включёнными ровно эти консоли (пустой список выключает все). */
export function setAccountsInUse(db: Db, ids: string[]): void {
  const uid = currentUserId();
  if (uid) {
    setUserAccounts(db, uid, ids);
    return;
  }
  const keep = new Set(ids);
  const update = db.prepare('UPDATE google_accounts SET in_use = ? WHERE id = ?');
  db.transaction(() => {
    for (const a of listAccounts(db)) update.run(keep.has(a.id) ? 1 : 0, a.id);
  })();
}

export function getAccount(db: Db, id: string): AccountRow | undefined {
  return db.prepare('SELECT * FROM google_accounts WHERE id = ?').get(id) as
    | AccountRow
    | undefined;
}

export function deleteAccount(db: Db, id: string): void {
  db.prepare('DELETE FROM google_accounts WHERE id = ?').run(id);
}

export function relabelAccount(db: Db, id: string, label: string | null): void {
  db.prepare('UPDATE google_accounts SET label = ? WHERE id = ?').run(label, id);
}

export function markRevoked(db: Db, id: string, reason: string): void {
  db.prepare(
    "UPDATE google_accounts SET status = 'revoked', last_error = ?, status_at = CAST(strftime('%s','now') AS INTEGER) WHERE id = ?"
  ).run(reason, id);
}

export function markError(db: Db, id: string, reason: string): void {
  db.prepare(
    "UPDATE google_accounts SET status = 'error', last_error = ?, status_at = CAST(strftime('%s','now') AS INTEGER) WHERE id = ?"
  ).run(reason, id);
}

export function markActive(db: Db, id: string): void {
  db.prepare(
    "UPDATE google_accounts SET status = 'active', last_error = NULL, status_at = CAST(strftime('%s','now') AS INTEGER) WHERE id = ?"
  ).run(id);
}

/** После удачного запроса к Google: консоль снова рабочая (без записи, если уже). */
export function markActiveIfNeeded(db: Db, acc: AccountRow): void {
  if (acc.status === 'active') return;
  markActive(db, acc.id);
  acc.status = 'active';
  acc.last_error = null;
}

export function updateTokens(
  db: Db,
  id: string,
  patch: { access_token: string; expires_at: number }
): void {
  db.prepare(
    'UPDATE google_accounts SET access_token = ?, expires_at = ? WHERE id = ?'
  ).run(patch.access_token, patch.expires_at, id);
}

/** Скрытые консоли — только для «Найти сайт» в скрытом режиме. */
export function listPrivateAccounts(db: Db): AccountRow[] {
  return db.prepare('SELECT * FROM google_accounts WHERE is_private = 1 ORDER BY added_at ASC, rowid ASC').all() as AccountRow[];
}

export function isPrivateAccount(db: Db, id: string): boolean {
  return !!db.prepare('SELECT 1 FROM google_accounts WHERE id = ? AND is_private = 1').get(id);
}

/** Сделать консоль скрытой (true) или обычной (false). */
export function setAccountPrivate(db: Db, id: string, on: boolean): void {
  db.prepare('UPDATE google_accounts SET is_private = ? WHERE id = ?').run(on ? 1 : 0, id);
}
