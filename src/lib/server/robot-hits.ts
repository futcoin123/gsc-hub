// Роботы и проверки в счётчике (просьба владелицы 09.12.2026: «нужно сделать
// так, чтобы верно считалось — что роботы, а что люди. и клики по кнопке
// также»). Переходы к оплате и нажатия, которые панель не засчитала людям,
// не выбрасываются молча: они лежат здесь по дню, сайту, виду и причине, и
// «Кнопки», API и CSV показывают их рядом с людьми.
//
// Роботы с честным названием (Googlebot, Ahrefs, headless, Playwright…) сюда не
// попадают: их отсеивает ещё код счётчика на сайте, до панели они не доходят.
import type { Db } from './db';
import { localToday } from './gsc-calendar';
import type { RobotReason } from '$lib/utils/robot-reason';
export { ROBOT_REASON, type RobotReason } from '$lib/utils/robot-reason';

/** Что считаем: переход к оплате и нажатия (кнопка, ссылка на другой сайт, ссылка). */
export const ROBOT_KINDS = new Set(['submit', 'button', 'out', 'link']);

export function recordRobot(db: Db, host: string, kind: string, reason: RobotReason, day: string = localToday(), n = 1): void {
  if (!ROBOT_KINDS.has(kind) || n <= 0) return;
  db.prepare(
    `INSERT INTO counter_robots (day, host, kind, reason, n) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(day, host, kind, reason) DO UPDATE SET n = n + excluded.n`
  ).run(day, host, kind, reason, n);
}

export interface RobotRow {
  host: string;
  kind: string;
  reason: string;
  n: number;
}

export function robotsForRange(db: Db, startDate: string, endDate: string): RobotRow[] {
  return db
    .prepare('SELECT host, kind, reason, SUM(n) AS n FROM counter_robots WHERE day >= ? AND day <= ? GROUP BY host, kind, reason')
    .all(startDate, endDate) as RobotRow[];
}

/** Роботы по дням — для разбивки по дням в API и CSV. */
export function robotsByDay(db: Db, startDate: string, endDate: string, host: string): (RobotRow & { day: string })[] {
  return db
    .prepare('SELECT day, host, kind, reason, SUM(n) AS n FROM counter_robots WHERE day >= ? AND day <= ? AND host = ? GROUP BY day, kind, reason')
    .all(startDate, endDate, host) as (RobotRow & { day: string })[];
}

/** С какого дня есть счёт роботов; null — ещё не было. */
export function robotsSince(db: Db): string | null {
  return (db.prepare('SELECT MIN(day) AS d FROM counter_robots').get() as { d: string | null }).d;
}

/** Сводка: переходы к оплате и «другие кнопки» (кнопка и ссылка на другой сайт, как в колонке) роботов, с причинами. */
export function robotTotals(rows: RobotRow[]): { checkouts: number; buttons: number; reasons: Record<string, number> } {
  const out = { checkouts: 0, buttons: 0, reasons: {} as Record<string, number> };
  for (const r of rows) {
    if (r.kind === 'submit') out.checkouts += r.n;
    else if (r.kind === 'button' || r.kind === 'out') out.buttons += r.n;
    else continue;
    out.reasons[r.reason] = (out.reasons[r.reason] ?? 0) + r.n;
  }
  return out;
}
