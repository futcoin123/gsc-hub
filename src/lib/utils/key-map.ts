// Пометки «главный» и «второстепенный» у ключей сайта — по «Карте ключей FUT».
// Ключ из Search Console совпадает с ключом карты, если это та же фраза, один
// из её вариантов в группе карты (Google считает их одним запросом) или те же
// слова в другом порядке.
import { COUNTRY, MAP_COUNTRY } from './locale-names';

export type KeyRole = 'main' | 'secondary';

export interface MapPage {
  /** Страна в карте: DE, IT, ES, NL, PL, FR, AT, UK, US. */
  country: string;
  /** Адрес страницы на сайте, например «/» или «/de/fc-coins/». */
  url: string;
  key: string;
  role: KeyRole;
  alts: string[];
  /** Из какой карты: «WoW» — «Карта ключей WoW»; нет поля — «Карта ключей FUT». */
  map?: 'WoW';
}

export interface KeyMark {
  role: KeyRole;
  page: MapPage;
  /** Запрос — сама фраза карты, а не её вариант. */
  same: boolean;
}

export const normKey = (q: string) => q.normalize('NFC').toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();
const wordsOf = (q: string) => [...new Set(normKey(q).split(' '))].sort().join(' ');

export const ROLE_LABEL: Record<KeyRole, string> = { main: 'главный', secondary: 'второстеп.' };

/** Функция «запрос → пометка карты»; главный ключ важнее второстепенного. */
export function keyMarker(pages: MapPage[]): (query: string) => KeyMark | null {
  const exact = new Map<string, KeyMark>();
  const loose = new Map<string, KeyMark>();
  const put = (m: Map<string, KeyMark>, k: string, mark: KeyMark) => {
    const cur = m.get(k);
    if (!cur || (cur.role === 'secondary' && mark.role === 'main')) m.set(k, mark);
  };
  for (const p of pages) {
    for (const k of [p.key, ...p.alts]) {
      const mark = { role: p.role, page: p, same: normKey(k) === normKey(p.key) };
      put(exact, normKey(k), mark);
      put(loose, wordsOf(k), { ...mark, same: false });
    }
  }
  return (q) => exact.get(normKey(q)) ?? loose.get(wordsOf(q)) ?? null;
}

/** Подсказка к пометке: что это за ключ и где он стоит в карте. */
export function markTitle(m: KeyMark): string {
  const what = m.role === 'main' ? 'Главный ключ сайта' : 'Второстепенный ключ сайта';
  const via = m.same ? '' : ` — тот же запрос, что «${m.page.key}»`;
  return `${what} по ${mapName(m.page)}${via}. Страница по карте: ${m.page.url} (${m.page.country})`;
}

/** Страна страницы карты названием из списка владелицы: US → United States. */
export function mapGeo(country: string): string {
  return COUNTRY[MAP_COUNTRY[country] ?? ''] ?? country;
}

/** Ключ сайта для строки сайта: главный или один из 1–3 продающих второстепенных, с запросами из карты. */
export interface MapKey {
  country: string;
  url: string;
  key: string;
  role: KeyRole;
  /** «Сент.» карты — запросов в Google за сентябрь 2026 (первая цифра в виде «План»). */
  volume: number;
  /** «Ср.» карты — в среднем за 12 месяцев. */
  avg: number;
  /** Частотность Ahrefs по карте; null — данных Ahrefs нет (карта до 18.11.2026 — тоже). */
  ahrefs?: number | null;
  /** «WoW» — ключ из «Карты ключей WoW»: там только Ahrefs, volume и avg — тоже Ahrefs. */
  map?: 'WoW';
}

/** Название карты ключа в подсказках: «Карте ключей FUT» или «Карте ключей WoW». */
export const mapName = (k: { map?: string }) => (k.map === 'WoW' ? '«Карте ключей WoW»' : '«Карте ключей FUT»');
/** Подсказка к числу запросов ключа карты. */
export const volumeTitle = (k: { volume: number; avg: number; map?: string }) =>
  k.map === 'WoW'
    ? `Запросов в месяц по Ahrefs в стране ключа: ${k.volume.toLocaleString('ru-RU')} («Карта ключей WoW»)`
    : `Запросов в Google по карте: ${k.volume.toLocaleString('ru-RU')} в сентябре 2026, в среднем ${k.avg.toLocaleString('ru-RU')} в месяц за год`;

/**
 * Для строки сайта (просьба владелицы 14.11.2026, уточнено 17.11.2026): по
 * каждой стране карты — главный ключ и до трёх продающих второстепенных с
 * запросами (вид «План» карты, цифра «Сент.»). У каждого — страна, нужна сайту
 * с языковыми папками.
 */
export function mapSummary(keys: MapKey[]): { main: (MapKey & { geo: string; cc: string })[]; secondary: (MapKey & { geo: string; cc: string })[] } {
  // Записи из старой карты (до 17.11.2026) без цифр — не падаем, показываем 0.
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const withGeo = (k: MapKey) => ({ ...k, volume: num(k.volume), avg: num(k.avg), geo: mapGeo(k.country), cc: k.country });
  return { main: keys.filter((k) => k.role === 'main').map(withGeo), secondary: keys.filter((k) => k.role === 'secondary').map(withGeo) };
}

/** Подпись главного ключа: у сайта с несколькими главными — с коротким кодом страны: «fifa coins (NL)». */
export const mainLabel = (m: { key: string; cc: string }, many: boolean) => (many ? `${m.key} (${m.cc})` : m.key);

/** Страницы карты, ни один ключ которых не встретился среди запросов сайта за период. */
export function missingKeys(pages: MapPage[], queries: string[]): MapPage[] {
  const qs = new Set(queries.map(normKey));
  const qw = new Set(queries.map(wordsOf));
  return pages.filter((p) => ![p.key, ...p.alts].some((k) => qs.has(normKey(k)) || qw.has(wordsOf(k))));
}

/** Сколько ключей на страну идёт в ТЗ группы: не меньше 5, не больше 10. */
export const GEO_KEYS_MIN = 5;
export const GEO_KEYS_MAX = 10;
/** Сколько ключей дать блоку страны: по строке на ключ, но 5–10 (просьба владелицы). */
export const geoKeyCount = (rows: number, available: number) => Math.min(available, Math.max(GEO_KEYS_MIN, Math.min(rows, GEO_KEYS_MAX)));

/**
 * Ключи под страну для ТЗ группы (просьба владелицы 13.11.2026: «на одну гео
 * минимум 5 ключей, любые на эту тему, как они там звучат»): сначала ключи
 * темы страны из «Карты ключей FUT» (коммерческие группы «Монеты», от частых к
 * редким), потом главные и второстепенные ключи сайтов этой страны; без
 * повторов. Страна — названием, как колонка «Гео» (Italy…).
 */
export function geoKeywords(map: Map<string, MapPage[]>, topics: Record<string, string[]> = {}, n = 15): Record<string, string[]> {
  const pools = new Map<string, string[]>();
  const pool = (geo: string) => pools.get(geo) ?? (pools.set(geo, []), pools.get(geo)!);
  for (const [country, keys] of Object.entries(topics)) pool(mapGeo(country)).push(...keys);
  const site = new Map<string, { main: string[]; secondary: string[]; alts: string[] }>();
  for (const pages of map.values()) {
    for (const p of pages) {
      const geo = mapGeo(p.country);
      const s = site.get(geo) ?? { main: [], secondary: [], alts: [] };
      s[p.role].push(p.key);
      s.alts.push(...p.alts);
      site.set(geo, s);
    }
  }
  for (const [geo, s] of site) pool(geo).push(...s.main, ...s.secondary, ...s.alts);
  const out: Record<string, string[]> = {};
  for (const [geo, list] of pools) {
    const seen = new Set<string>();
    const keys: string[] = [];
    for (const k of list) {
      const nk = normKey(k);
      if (!nk || seen.has(nk)) continue;
      seen.add(nk);
      keys.push(k.trim());
      if (keys.length >= n) break;
    }
    out[geo] = keys;
  }
  return out;
}
