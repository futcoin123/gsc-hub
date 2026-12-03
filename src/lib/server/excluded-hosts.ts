// Скрытые сайты (владелица, 02–03.12.2026: сайт не должен быть виден никому,
// кто входит в панель). По домену без www, сразу из всех разделов: сайты
// консолей (listSitesForAccount), свои сайты со счётчиком без консоли
// (own-sites.ts), «Кнопки» и «Найти сайт» без скрытого режима. Счётчик сайта
// события по-прежнему принимает. Скрыть и вернуть — «Найти сайт» в скрытом
// режиме (private-mode.ts).
import type { Db } from './db';

const norm = (h: string) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^sc-domain:/, '').split('/')[0].replace(/^www\./, '').replace(/\.$/, '');

export function excludedHosts(db: Db): Set<string> {
  return new Set((db.prepare('SELECT host FROM excluded_hosts').all() as { host: string }[]).map((r) => r.host));
}

export function listExcludedHosts(db: Db): { host: string; addedAt: number }[] {
  return (db.prepare('SELECT host, added_at FROM excluded_hosts ORDER BY host').all() as { host: string; added_at: number }[]).map((r) => ({ host: r.host, addedAt: r.added_at }));
}

/** Убрать сайт из хаба; false — не похоже на домен. */
export function excludeHost(db: Db, raw: string): boolean {
  const host = norm(raw);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return false;
  db.prepare('INSERT OR IGNORE INTO excluded_hosts (host, added_at) VALUES (?, ?)').run(host, Date.now());
  return true;
}

/** Вернуть сайт в хаб. */
export function includeHost(db: Db, raw: string): void {
  db.prepare('DELETE FROM excluded_hosts WHERE host = ?').run(norm(raw));
}

/** Сайт (property или домен) убран из хаба. */
export const isExcluded = (excluded: Set<string>, site: string) => excluded.size > 0 && excluded.has(norm(site));
