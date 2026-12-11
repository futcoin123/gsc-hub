// «Ключи сайтов» файлом (владелица 11.12.2026: «также сделай тут возможность
// скачать данные»): таблица сайтов как на экране и все ключи Google всех
// сайтов таблицы — по строке на ключ и страницу, с пометкой карты, типом ключа
// и переходами к оплате (как в раскрытой строке).
import { excelDec } from './excel-csv';
import { classifyIntent } from './intent';
import { keyMarker, ROLE_LABEL, type MapPage } from './key-map';
import { checkoutLeads } from './checkout-lead';

type Km = { key: string; volume: number; cc: string };
export interface SiteLine {
  site: string;
  label: string;
  console: string;
  manual: boolean;
  error?: string;
  map: { main: Km[]; secondary: Km[] } | null;
  impressions: number;
  clicks: number;
  ctr: number;
  position: number | null;
  visits: number;
  direct: number;
  pay: number;
  purchases: { name: string; date: string | null; links: number }[];
  languages: string[];
  geos: string[];
}

const kmText = (list: Km[], many: boolean) => list.map((k) => `${many ? `${k.cc}: ` : ''}${k.key} (${k.volume})`).join(', ');

export const SITE_HEAD = ['Сайт', 'Метка', 'Консоль', 'Главный ключ карты (запросов)', 'Второстепенные ключи карты', 'Показы', 'Клики', 'CTR %', 'Позиция', 'Входы (счётчик)', 'Прямые', 'Перешли к оплате', 'Закупки ссылок', 'Язык', 'Гео', 'Примечание'];

export function siteRows(sites: SiteLine[]): unknown[][] {
  return [
    SITE_HEAD,
    ...sites.map((s) => {
      const gsc = !s.manual && !s.error;
      const many = (s.map?.main.length ?? 0) > 1;
      return [
        s.site, s.label, s.manual ? '' : s.console,
        s.map ? kmText(s.map.main, many) : '', s.map ? kmText(s.map.secondary, many) : '',
        gsc ? s.impressions : '', gsc ? s.clicks : '', gsc ? excelDec(s.ctr * 100) : '', gsc ? excelDec(s.position) : '',
        s.visits, s.direct, s.pay,
        s.purchases.map((p) => `${p.date ? p.date.split('-').reverse().join('.') : 'без даты'} · ${p.name}${p.links ? ` · ${p.links} ссыл.` : ''}`).join('; '),
        s.languages.join(', '), s.geos.join(', '),
        s.manual ? 'нет в Search Console — только счётчик и карта' : s.error ? `Google не ответил: ${s.error.slice(0, 200)}` : s.map ? '' : 'нет в карте ключей'
      ];
    })
  ];
}

export interface KeyRow { query: string; page: string; position: number; impressions: number; clicks: number; ctr: number }
export interface SiteKeys {
  site: string;
  label: string;
  rows: KeyRow[];
  keyMap: MapPage[] | null;
  checkouts: Record<string, number>;
  note?: string;
}

export const KEY_HEAD = ['Сайт', 'Метка', 'Ключ', 'Карта', 'Тип', 'Страница', 'Позиция', 'Показы', 'Клики', 'CTR %', 'Перешли к оплате (со страницы)', 'Примечание'];

const pathOf = (page: string) => {
  try {
    return new URL(page).pathname;
  } catch {
    return page;
  }
};

/** Все ключи сайтов: сначала больше показов. Переходы к оплате страницы — у одного её ключа (с наибольшими кликами), как в таблице. */
export function keyRows(sites: SiteKeys[]): unknown[][] {
  const out: unknown[][] = [KEY_HEAD];
  for (const s of sites) {
    if (s.note) {
      out.push([s.site, s.label, '', '', '', '', '', '', '', '', '', s.note]);
      continue;
    }
    const mark = s.keyMap ? keyMarker(s.keyMap) : () => null;
    const leads = checkoutLeads(s.rows, pathOf);
    const sorted = [...s.rows].sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks || a.query.localeCompare(b.query));
    for (const r of sorted) {
      const m = mark(r.query);
      const t = classifyIntent(r.query, r.page);
      const lead = leads.get(pathOf(r.page)) === r.query;
      out.push([
        s.site, s.label, r.query,
        m ? `${ROLE_LABEL[m.role]}${m.page.map === 'WoW' ? ' (WoW)' : ''}` : '',
        t === 'conv' ? 'конверсия' : t === 'brand' ? 'бренд/комм.' : '',
        r.page, excelDec(r.position), r.impressions, r.clicks, excelDec(r.ctr * 100),
        lead ? (s.checkouts[pathOf(r.page)] ?? 0) || '' : '', ''
      ]);
    }
  }
  return out;
}
