import type { Db } from './db';
import { DISPLAY_TIME_ZONE, localToday } from './gsc-calendar';
import { csvHeader, csvLine } from './csv';
import { countedHosts, normHost } from './button-clicks';
import { allowsSite, type ApiCaller } from './api-token';
import { excludedHosts } from './excluded-hosts';
import { sourceOf, type SourceGroup } from '$lib/utils/traffic-source';
import { robotsByDay, robotsForRange, robotsSince } from './robot-hits';

// Единый счётчик сайтов для /api/v1/counter и MCP (владелица 04.12.2026:
// «добавь ручку счётчика» — для аудита FC-сайтов). Только чтение того, что
// панель уже показывает в «Кнопках» и «Найти сайт»: просмотры с источниками,
// визиты и отказы, время, нажатия, переходы к оплате и их источники.
// Свои визиты и роботов панель отсеивает ещё при приёме (own-visitors.ts),
// в числах людей их нет. Роботы и проверки (переходы к оплате и нажатия, не
// засчитанные людям) — отдельными полями *_robots с причинами (robot-hits.ts),
// с robots_since. Дни — по Берлину, как у счётчика.

export const COUNTER_MAX_DAYS = 480;

export interface CounterRange {
  start: string;
  end: string;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const realDay = (s: string) => DAY_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * Период из параметров: `start` и `end` (ГГГГ-ММ-ДД, оба включительно) или
 * `days` — последние N дней по Берлину вместе с сегодняшним (по умолчанию 28,
 * как «Кнопки»). Ошибка — текст для ответа 400.
 */
export function counterRange(get: (k: string) => unknown, today: string = localToday()): CounterRange {
  const s = String(get('start') ?? '').trim();
  const e = String(get('end') ?? '').trim();
  if (s || e) {
    const start = s || e;
    const end = e || today;
    if (!realDay(start) || !realDay(end)) throw new Error('start и end — даты ГГГГ-ММ-ДД');
    if (start > end) throw new Error('start позже end');
    if ((Date.parse(end) - Date.parse(start)) / DAY_MS + 1 > COUNTER_MAX_DAYS) throw new Error(`период не больше ${COUNTER_MAX_DAYS} дней`);
    return { start, end };
  }
  const raw = get('days');
  const n = Math.floor(Number(raw === undefined || raw === null || raw === '' ? 28 : raw));
  if (!Number.isFinite(n) || n < 1 || n > COUNTER_MAX_DAYS) throw new Error(`days должен быть 1..${COUNTER_MAX_DAYS}`);
  return { start: shift(today, -(n - 1)), end: today };
}

/** Входы по группам источника: google и bing отдельно от прочих поисковиков. */
export interface SourceSplit {
  google: number;
  bing: number;
  search: number;
  ai: number;
  social: number;
  site: number;
  direct: number;
  tag: number;
}

const emptySplit = (): SourceSplit => ({ google: 0, bing: 0, search: 0, ai: 0, social: 0, site: 0, direct: 0, tag: 0 });

function splitKey(target: string): keyof SourceSplit | null {
  const s = sourceOf(target);
  if (!s) return null;
  if (s.key === 'Google') return 'google';
  if (s.key === 'Bing') return 'bing';
  return s.group;
}

export interface CounterTotals {
  /** Все просмотры страниц, вместе с переходами внутри сайта. */
  views: number;
  /** Входы на сайт: просмотры с внешним источником или прямые. */
  entries: number;
  sources: SourceSplit;
  visits: number;
  bounces: number;
  seconds: number;
  /** Нажатия кнопок и внешних ссылок (без перехода к оплате). */
  buttons: number;
  /** Переходы к оплате (302 на кассу, после просмотра и не чаще раза в 30 минут). */
  checkouts: number;
}

/** Не засчитано людям: роботы и проверки (robot-hits.ts), только с robots_since. */
export interface RobotSplit {
  checkouts_robots: number;
  buttons_robots: number;
}

export interface CounterSiteRow extends CounterTotals, CheckoutSplit, RobotSplit {
  site: string;
  /** Причины по роботам и проверкам (к оплате и кнопки вместе): no-visit, fast, robot, bot. */
  robot_reasons: Record<string, number>;
  checkout_sources: { source: string; group: SourceGroup | 'unknown'; n: number }[];
  last_day: string | null;
}

/** Переходы к оплате по источнику входа: Google, ИИ-помощники, прямые. */
export interface CheckoutSplit {
  checkouts_google: number;
  checkouts_ai: number;
  checkouts_direct: number;
}

export interface CounterPageRow extends CheckoutSplit {
  page: string;
  views: number;
  entries: number;
  google: number;
  /** Входы из ИИ-помощников (ChatGPT, Perplexity, Gemini, Copilot, Claude). */
  ai: number;
  ai_sources: Record<string, number>;
  direct: number;
  seconds: number;
  buttons: number;
  checkouts: number;
  /** Переходы к оплате с этой страницы по источнику входа — только с checkout_pages_since. */
  checkout_sources: { source: string; group: SourceGroup | 'unknown'; n: number }[];
}

export interface CounterDayRow extends CheckoutSplit, RobotSplit {
  day: string;
  views: number;
  entries: number;
  google: number;
  ai: number;
  direct: number;
  buttons: number;
  checkouts: number;
}

export interface CounterSiteDetail extends CounterSiteRow {
  pages: CounterPageRow[];
  actions: { kind: string; label: string; target: string; page: string; n: number }[];
  entry_sources: { source: string; group: SourceGroup; n: number }[];
  days: CounterDayRow[];
}

const emptyTotals = (): CounterTotals => ({ views: 0, entries: 0, sources: emptySplit(), visits: 0, bounces: 0, seconds: 0, buttons: 0, checkouts: 0 });

const emptyCheckoutSplit = (): CheckoutSplit => ({ checkouts_google: 0, checkouts_ai: 0, checkouts_direct: 0 });
const emptyRobots = () => ({ checkouts_robots: 0, buttons_robots: 0, robot_reasons: {} as Record<string, number> });
/** Вид нажатия → поле роботов (как колонки людей: buttons — кнопка и ссылка на другой сайт). */
const robotKey = (kind: string): keyof RobotSplit | null => (kind === 'submit' ? 'checkouts_robots' : kind === 'button' || kind === 'out' ? 'buttons_robots' : null);

/** Источник перехода к оплате → колонка checkouts_google / _ai / _direct (или никакая). */
function checkoutKey(source: string): keyof CheckoutSplit | null {
  const s = source && source !== '(unknown)' ? sourceOf(source) : null;
  if (!s) return null;
  if (s.key === 'Google') return 'checkouts_google';
  if (s.group === 'ai') return 'checkouts_ai';
  if (s.group === 'direct') return 'checkouts_direct';
  return null;
}

/** Источник перехода к оплате (вход того же посетителя) → подпись и группа. */
function checkoutSources(rows: { source: string; n: number }[]): CounterSiteRow['checkout_sources'] {
  const by = new Map<string, CounterSiteRow['checkout_sources'][number]>();
  for (const r of rows) {
    const s = r.source && r.source !== '(unknown)' ? sourceOf(r.source) : null;
    const label = s?.label ?? '(unknown)';
    const cur = by.get(label) ?? { source: label, group: s?.group ?? 'unknown', n: 0 };
    cur.n += r.n;
    by.set(label, cur);
  }
  return [...by.values()].sort((a, b) => b.n - a.n || a.source.localeCompare(b.source));
}

/** Сайты, от которых счётчик что-то прислал за период. */
function hostsInRange(db: Db, r: CounterRange): string[] {
  const rows = db
    .prepare(
      `SELECT host FROM button_clicks WHERE day >= ? AND day <= ?
       UNION SELECT host FROM page_time WHERE day >= ? AND day <= ?
       UNION SELECT host FROM visit_stats WHERE day >= ? AND day <= ?`
    )
    .all(r.start, r.end, r.start, r.end, r.start, r.end) as { host: string }[];
  return rows.map((x) => x.host);
}

/** С какого дня переходы к оплате записаны и по странице (checkout_pages). */
export function checkoutPagesSince(db: Db): string | null {
  const r = db.prepare('SELECT MIN(day) AS day FROM checkout_pages').get() as { day: string | null };
  return r.day;
}

/** Первый день, с которого у панели есть данные счётчика (после перехода на единый счётчик). */
export function counterSince(db: Db): string | null {
  const r = db.prepare('SELECT MIN(day) AS day FROM button_clicks').get() as { day: string | null };
  return r.day;
}

/**
 * Итоги по всем сайтам счётчика за период. `visible` решает, какие сайты
 * отдавать (область ключа, скрытые сайты).
 */
export function counterSites(db: Db, r: CounterRange, visible: (host: string) => boolean): CounterSiteRow[] {
  const sites = new Map<string, CounterSiteRow>();
  const row = (host: string) => {
    let cur = sites.get(host);
    if (!cur) sites.set(host, (cur = { site: host, ...emptyTotals(), ...emptyCheckoutSplit(), ...emptyRobots(), checkout_sources: [], last_day: null }));
    return cur;
  };
  for (const h of hostsInRange(db, r)) if (visible(h)) row(h);

  const clicks = db
    .prepare(
      `SELECT host, kind, target, SUM(n) AS n, MAX(day) AS last FROM button_clicks
       WHERE day >= ? AND day <= ? GROUP BY host, kind, target`
    )
    .all(r.start, r.end) as { host: string; kind: string; target: string; n: number; last: string }[];
  for (const c of clicks) {
    const s = sites.get(c.host);
    if (!s) continue;
    if (!s.last_day || c.last > s.last_day) s.last_day = c.last;
    if (c.kind === 'view') {
      s.views += c.n;
      const k = splitKey(c.target);
      if (k) {
        s.entries += c.n;
        s.sources[k] += c.n;
      }
    } else if (c.kind === 'submit') s.checkouts += c.n;
    else if (c.kind === 'button' || c.kind === 'out') s.buttons += c.n;
  }
  const time = db.prepare('SELECT host, SUM(seconds) AS s FROM page_time WHERE day >= ? AND day <= ? GROUP BY host').all(r.start, r.end) as { host: string; s: number }[];
  for (const t of time) {
    const s = sites.get(t.host);
    if (s) s.seconds += t.s;
  }
  const visits = db
    .prepare('SELECT host, SUM(visits) AS v, SUM(bounces) AS b FROM visit_stats WHERE day >= ? AND day <= ? GROUP BY host')
    .all(r.start, r.end) as { host: string; v: number; b: number }[];
  for (const v of visits) {
    const s = sites.get(v.host);
    if (s) {
      s.visits += v.v;
      s.bounces += v.b;
    }
  }
  const cs = db
    .prepare('SELECT host, source, SUM(n) AS n FROM checkout_sources WHERE day >= ? AND day <= ? GROUP BY host, source')
    .all(r.start, r.end) as { host: string; source: string; n: number }[];
  const csBy = new Map<string, { source: string; n: number }[]>();
  for (const c of cs) {
    const site = sites.get(c.host);
    if (!site) continue;
    (csBy.get(c.host) ?? csBy.set(c.host, []).get(c.host)!).push(c);
    const k = checkoutKey(c.source);
    if (k) site[k] += c.n;
  }
  for (const [h, list] of csBy) sites.get(h)!.checkout_sources = checkoutSources(list);
  for (const rb of robotsForRange(db, r.start, r.end)) {
    const s = sites.get(rb.host);
    const k = robotKey(rb.kind);
    if (!s || !k) continue;
    s[k] += rb.n;
    s.robot_reasons[rb.reason] = (s.robot_reasons[rb.reason] ?? 0) + rb.n;
  }

  return [...sites.values()].sort((a, b) => b.checkouts - a.checkouts || b.entries - a.entries || b.views - a.views || a.site.localeCompare(b.site));
}

/** Один сайт: итоги, страницы, действия, источники входов и разбивка по дням. */
export function counterSite(db: Db, rawHost: string, r: CounterRange): CounterSiteDetail {
  const host = normHost(rawHost);
  const base = counterSites(db, r, (h) => h === host)[0] ?? { site: host, ...emptyTotals(), ...emptyCheckoutSplit(), ...emptyRobots(), checkout_sources: [], last_day: null };

  const pages = new Map<string, CounterPageRow>();
  const page = (p: string) => {
    let cur = pages.get(p);
    if (!cur) pages.set(p, (cur = { page: p, views: 0, entries: 0, google: 0, ai: 0, ai_sources: {}, direct: 0, seconds: 0, buttons: 0, checkouts: 0, checkouts_google: 0, checkouts_ai: 0, checkouts_direct: 0, checkout_sources: [] }));
    return cur;
  };
  const days = new Map<string, CounterDayRow>();
  const dayRow = (d: string) => {
    let cur = days.get(d);
    if (!cur) days.set(d, (cur = { day: d, views: 0, entries: 0, google: 0, ai: 0, direct: 0, buttons: 0, checkouts: 0, checkouts_google: 0, checkouts_ai: 0, checkouts_direct: 0, checkouts_robots: 0, buttons_robots: 0 }));
    return cur;
  };
  const entry = new Map<string, { source: string; group: SourceGroup; n: number }>();
  const actions = new Map<string, CounterSiteDetail['actions'][number]>();

  const rows = db
    .prepare(
      `SELECT day, page, kind, label, target, SUM(n) AS n FROM button_clicks
       WHERE host = ? AND day >= ? AND day <= ? GROUP BY day, page, kind, label, target`
    )
    .all(host, r.start, r.end) as { day: string; page: string; kind: string; label: string; target: string; n: number }[];
  for (const c of rows) {
    const p = page(c.page);
    const d = dayRow(c.day);
    if (c.kind === 'view') {
      p.views += c.n;
      d.views += c.n;
      const s = sourceOf(c.target);
      if (!s) continue;
      p.entries += c.n;
      d.entries += c.n;
      if (s.key === 'Google') {
        p.google += c.n;
        d.google += c.n;
      } else if (s.group === 'direct') {
        p.direct += c.n;
        d.direct += c.n;
      } else if (s.group === 'ai') {
        p.ai += c.n;
        d.ai += c.n;
        p.ai_sources[s.label] = (p.ai_sources[s.label] ?? 0) + c.n;
      }
      const e = entry.get(s.label) ?? { source: s.label, group: s.group, n: 0 };
      e.n += c.n;
      entry.set(s.label, e);
      continue;
    }
    if (c.kind === 'submit') {
      p.checkouts += c.n;
      d.checkouts += c.n;
    } else if (c.kind === 'button' || c.kind === 'out') {
      p.buttons += c.n;
      d.buttons += c.n;
    }
    const k = `${c.kind}\n${c.label}\n${c.target}\n${c.page}`;
    const a = actions.get(k) ?? { kind: c.kind, label: c.label, target: c.target, page: c.page, n: 0 };
    a.n += c.n;
    actions.set(k, a);
  }
  const time = db
    .prepare('SELECT page, SUM(seconds) AS s FROM page_time WHERE host = ? AND day >= ? AND day <= ? GROUP BY page')
    .all(host, r.start, r.end) as { page: string; s: number }[];
  for (const t of time) page(t.page).seconds += t.s;

  // Источник перехода к оплате: по дням — с перехода на единый счётчик
  // (checkout_sources), по страницам — с checkout_pages_since.
  const csDays = db
    .prepare('SELECT day, source, SUM(n) AS n FROM checkout_sources WHERE host = ? AND day >= ? AND day <= ? GROUP BY day, source')
    .all(host, r.start, r.end) as { day: string; source: string; n: number }[];
  for (const c of csDays) {
    const k = checkoutKey(c.source);
    if (k) dayRow(c.day)[k] += c.n;
  }
  const csPages = db
    .prepare('SELECT page, source, SUM(n) AS n FROM checkout_pages WHERE host = ? AND day >= ? AND day <= ? GROUP BY page, source')
    .all(host, r.start, r.end) as { page: string; source: string; n: number }[];
  const byPage = new Map<string, { source: string; n: number }[]>();
  for (const c of csPages) {
    const k = checkoutKey(c.source);
    if (k) page(c.page)[k] += c.n;
    (byPage.get(c.page) ?? byPage.set(c.page, []).get(c.page)!).push(c);
  }
  for (const [p, list] of byPage) page(p).checkout_sources = checkoutSources(list);
  for (const rb of robotsByDay(db, r.start, r.end, host)) {
    const k = robotKey(rb.kind);
    if (k) dayRow(rb.day)[k] += rb.n;
  }

  return {
    ...base,
    pages: [...pages.values()].sort((a, b) => b.checkouts - a.checkouts || b.entries - a.entries || b.views - a.views),
    actions: [...actions.values()].sort((a, b) => Number(b.kind === 'submit') - Number(a.kind === 'submit') || b.n - a.n).slice(0, 500),
    entry_sources: [...entry.values()].sort((a, b) => b.n - a.n || a.source.localeCompare(b.source)),
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
  };
}

/** Ошибка ответа: 400 — параметры, 404 — сайта нет для этого ключа. */
export class CounterError extends Error {
  constructor(readonly status: 400 | 404, message: string) {
    super(message);
  }
}

/** Домен из любого написания: example.com, sc-domain:example.com, https://www.example.com/x. */
export const counterHost = (raw: string) => normHost(raw.trim().replace(/^sc-domain:/i, '').replace(/^https?:\/\//i, '').split(/[/?#:]/)[0]);

/**
 * Ответ ручки и инструмента MCP. Скрытые в панели сайты не отдаются, как и в
 * /api/v1/sites; чужой, скрытый и незнакомый счётчику сайт — одинаковый 404.
 */
export function counterAnswer(db: Db, caller: ApiCaller, get: (k: string) => unknown, today?: string) {
  let range: CounterRange;
  try {
    range = counterRange(get, today);
  } catch (e) {
    throw new CounterError(400, (e as Error).message);
  }
  const hidden = excludedHosts(db);
  const visible = (h: string) => !hidden.has(h) && allowsSite(caller, h);
  const head = { period_start: range.start, period_end: range.end, time_zone: DISPLAY_TIME_ZONE, counter_since: counterSince(db), checkout_pages_since: checkoutPagesSince(db), robots_since: robotsSince(db) };
  const site = String(get('site') ?? '').trim();
  if (!site) return { ...head, sites: counterSites(db, range, visible) };
  const host = counterHost(site);
  if (!host || !visible(host) || !countedHosts(db).has(host)) throw new CounterError(404, 'site not found');
  return { ...head, ...counterSite(db, host, range) };
}

/**
 * Файл «Скачать CSV» на странице «Кнопки» (владелица 04.12.2026: «давай файл
 * скачать» — для аудита FC-сайтов, без ключа API). Три раздела подряд, у
 * каждого своя строка-заголовок, между ними пустая строка: сайты, страницы,
 * нажатия. Имена колонок — как поля /api/v1/counter.
 */
export function counterCsv(db: Db, r: CounterRange, visible: (host: string) => boolean): string {
  const sites = counterSites(db, r, visible);
  const num = (n: number) => String(n);
  const list = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k}:${n}`).join('; ');
  const since = checkoutPagesSince(db);
  let out = csvLine([`counter ${r.start} — ${r.end} (${DISPLAY_TIME_ZONE}); checkouts by page source since ${since ?? '—'}; robots since ${robotsSince(db) ?? '—'}`]);
  out += '\n' + csvLine(['# sites']);
  out += csvHeader(['site', 'visits', 'bounces', 'views', 'entries', 'google', 'bing', 'search', 'ai', 'social', 'site_referrals', 'direct', 'utm', 'seconds', 'buttons', 'checkouts', 'checkouts_google', 'checkouts_ai', 'checkouts_direct', 'checkout_sources', 'checkouts_robots', 'buttons_robots', 'robot_reasons']);
  for (const x of sites) {
    const s = x.sources;
    out += csvLine([
      x.site, num(x.visits), num(x.bounces), num(x.views), num(x.entries),
      num(s.google), num(s.bing), num(s.search), num(s.ai), num(s.social), num(s.site), num(s.direct), num(s.tag),
      num(x.seconds), num(x.buttons), num(x.checkouts), num(x.checkouts_google), num(x.checkouts_ai), num(x.checkouts_direct),
      x.checkout_sources.map((c) => `${c.source}:${c.n}`).join('; '),
      num(x.checkouts_robots), num(x.buttons_robots), list(x.robot_reasons)
    ]);
  }
  const details = sites.map((x) => counterSite(db, x.site, r));
  out += '\n' + csvLine(['# pages']);
  out += csvHeader(['site', 'page', 'views', 'entries', 'google', 'ai', 'ai_sources', 'direct', 'seconds', 'buttons', 'checkouts', 'checkouts_google', 'checkouts_ai', 'checkouts_direct']);
  for (const d of details) {
    for (const p of d.pages) {
      out += csvLine([d.site, p.page, num(p.views), num(p.entries), num(p.google), num(p.ai), list(p.ai_sources), num(p.direct), num(p.seconds), num(p.buttons), num(p.checkouts), num(p.checkouts_google), num(p.checkouts_ai), num(p.checkouts_direct)]);
    }
  }
  out += '\n' + csvLine(['# days']);
  out += csvHeader(['site', 'day', 'views', 'entries', 'google', 'ai', 'direct', 'buttons', 'checkouts', 'checkouts_google', 'checkouts_ai', 'checkouts_direct', 'checkouts_robots', 'buttons_robots']);
  for (const d of details) {
    for (const x of d.days) {
      out += csvLine([d.site, x.day, num(x.views), num(x.entries), num(x.google), num(x.ai), num(x.direct), num(x.buttons), num(x.checkouts), num(x.checkouts_google), num(x.checkouts_ai), num(x.checkouts_direct), num(x.checkouts_robots), num(x.buttons_robots)]);
    }
  }
  out += '\n' + csvLine(['# actions']);
  out += csvHeader(['site', 'page', 'kind', 'label', 'target', 'n']);
  for (const d of details) {
    for (const a of d.actions) out += csvLine([d.site, a.page, a.kind, a.label, a.target, num(a.n)]);
  }
  return out;
}
