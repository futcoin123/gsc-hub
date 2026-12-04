// Ручка счётчика /api/v1/counter и инструмент MCP site_counter (владелица
// 04.12.2026: «добавь ручку счётчика» — для аудита FC-сайтов).
import { beforeEach, afterEach, it, expect, vi, describe } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from '../src/lib/server/db';
import { recordCheckoutSource, recordClick, recordTime } from '../src/lib/server/button-clicks';
import { excludeHost } from '../src/lib/server/excluded-hosts';
import type { ApiCaller } from '../src/lib/server/api-token';

let testDb: Db;
vi.mock('../src/lib/server/db', async (original) => ({ ...(await original<typeof import('../src/lib/server/db')>()), db: () => testDb }));
import { CounterError, counterAnswer, counterCsv, counterHost, counterRange } from '../src/lib/server/counter-api';
import { handleRpc, TOOLS } from '../src/lib/server/mcp';

const ALL: ApiCaller = { kind: 'env', keyId: null, sites: [] };
const IT: ApiCaller = { kind: 'key', keyId: 1, sites: ['sc-domain:futcoin.it'] };
const TODAY = '2026-12-04';
let dir: string;

const view = (host: string, page: string, source: string, day: string, n = 1) => {
  for (let i = 0; i < n; i++) recordClick(testDb, { host, page, kind: 'view', label: '', target: source }, day);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'counter-api-'));
  testDb = openDb(join(dir, 'hub.db'));
  // futcoin.it: 3 входа из Google и 1 прямой на главную, переход внутри сайта, кнопка и 2 перехода к оплате.
  view('futcoin.it', '/', 'google.com', '2026-11-20', 3);
  view('futcoin.it', '/', '(direct)', '2026-11-21');
  view('futcoin.it', '/comprare-crediti-fc-27/', '(internal)', '2026-11-21');
  recordClick(testDb, { host: 'futcoin.it', page: '/', kind: 'button', label: 'Ordina', target: '#ordine' }, '2026-11-20');
  recordClick(testDb, { host: 'futcoin.it', page: '/', kind: 'submit', label: '/pagamento/', target: 'cassa' }, '2026-11-20');
  recordClick(testDb, { host: 'futcoin.it', page: '/comprare-crediti-fc-27/', kind: 'submit', label: '/pagamento/', target: 'cassa' }, '2026-11-21');
  recordTime(testDb, { host: 'futcoin.it', page: '/', seconds: 90 }, '2026-11-20');
  recordCheckoutSource(testDb, 'futcoin.it', 'google.com', '2026-11-20');
  recordCheckoutSource(testDb, 'futcoin.it', '(direct)', '2026-11-21');
  testDb.prepare('INSERT INTO visit_stats (day, host, visits, bounces) VALUES (?, ?, ?, ?)').run('2026-11-20', 'futcoin.it', 4, 1);
  // Другой сайт и скрытый сайт.
  view('fccoin.it', '/', 'bing.com', '2026-11-22', 2);
  view('hidden.example', '/', 'google.com', '2026-11-22', 5);
  excludeHost(testDb, 'hidden.example');
  // Старые данные вне периода.
  view('futcoin.it', '/', 'google.com', '2026-10-01', 7);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const get = (q: Record<string, string>) => (k: string) => q[k] ?? null;

describe('период', () => {
  it('days — последние N дней вместе с сегодняшним, по умолчанию 28', () => {
    expect(counterRange(get({}), TODAY)).toEqual({ start: '2026-11-07', end: TODAY });
    expect(counterRange(get({ days: '1' }), TODAY)).toEqual({ start: TODAY, end: TODAY });
  });
  it('start и end — включительно; без end — по сегодня', () => {
    expect(counterRange(get({ start: '2026-11-01', end: '2026-11-30' }), TODAY)).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(counterRange(get({ start: '2026-11-13' }), TODAY)).toEqual({ start: '2026-11-13', end: TODAY });
  });
  it('неверные даты и слишком длинный период — ошибка', () => {
    expect(() => counterRange(get({ start: '2026-11-31' }), TODAY)).toThrow();
    expect(() => counterRange(get({ start: '2026-12-01', end: '2026-11-01' }), TODAY)).toThrow();
    expect(() => counterRange(get({ days: '0' }), TODAY)).toThrow();
    expect(() => counterRange(get({ start: '2024-01-01', end: TODAY }), TODAY)).toThrow();
  });
});

it('домен из любого написания', () => {
  expect(counterHost('sc-domain:futcoin.it')).toBe('futcoin.it');
  expect(counterHost('https://www.futcoin.it/comprare/')).toBe('futcoin.it');
  expect(counterHost('FUTCOIN.IT')).toBe('futcoin.it');
});

describe('все сайты', () => {
  const nov = { start: '2026-11-01', end: '2026-11-30' };

  it('итоги по сайтам за период: входы по источникам, время, визиты, переходы к оплате', () => {
    const r = counterAnswer(testDb, ALL, get(nov), TODAY) as unknown as { sites: Record<string, unknown>[]; counter_since: string; period_start: string };
    expect(r.period_start).toBe('2026-11-01');
    expect(r.counter_since).toBe('2026-10-01');
    expect(r.sites.map((s) => s.site)).toEqual(['futcoin.it', 'fccoin.it']);
    const it = r.sites[0];
    expect(it).toMatchObject({ views: 5, entries: 4, visits: 4, bounces: 1, seconds: 90, buttons: 1, checkouts: 2, last_day: '2026-11-21' });
    expect(it.sources).toMatchObject({ google: 3, direct: 1, bing: 0 });
    expect(it.checkout_sources).toEqual([
      { source: 'Google', group: 'search', n: 1 },
      { source: 'Прямой заход', group: 'direct', n: 1 }
    ]);
    expect(r.sites[1]).toMatchObject({ views: 2, entries: 2, checkouts: 0 });
    expect((r.sites[1].sources as Record<string, number>).bing).toBe(2);
  });

  it('скрытый в панели сайт не отдаётся', () => {
    const r = counterAnswer(testDb, ALL, get(nov), TODAY) as { sites: { site: string }[] };
    expect(r.sites.some((s) => s.site === 'hidden.example')).toBe(false);
  });

  it('ключ с областью видит только свои сайты', () => {
    const r = counterAnswer(testDb, IT, get(nov), TODAY) as { sites: { site: string }[] };
    expect(r.sites.map((s) => s.site)).toEqual(['futcoin.it']);
  });
});

describe('один сайт', () => {
  const q = { site: 'https://www.futcoin.it/', start: '2026-11-01', end: '2026-11-30' };

  it('страницы, действия, источники входов и дни', () => {
    const r = counterAnswer(testDb, IT, get(q), TODAY) as unknown as Record<string, unknown> & {
      pages: Record<string, unknown>[];
      actions: Record<string, unknown>[];
      entry_sources: Record<string, unknown>[];
      days: Record<string, unknown>[];
    };
    expect(r.site).toBe('futcoin.it');
    expect(r.checkouts).toBe(2);
    expect(r.pages[0]).toMatchObject({ page: '/', views: 4, entries: 4, google: 3, direct: 1, seconds: 90, buttons: 1, checkouts: 1 });
    expect(r.pages[1]).toMatchObject({ page: '/comprare-crediti-fc-27/', views: 1, entries: 0, checkouts: 1 });
    expect(r.actions[0]).toMatchObject({ kind: 'submit', n: 1 });
    expect(r.actions.some((a) => a.kind === 'view')).toBe(false);
    expect(r.entry_sources).toEqual([
      { source: 'Google', group: 'search', n: 3 },
      { source: 'Прямой заход', group: 'direct', n: 1 }
    ]);
    expect(r.days).toEqual([
      { day: '2026-11-20', views: 3, entries: 3, google: 3, direct: 0, buttons: 1, checkouts: 1 },
      { day: '2026-11-21', views: 2, entries: 1, google: 0, direct: 1, buttons: 0, checkouts: 1 }
    ]);
  });

  it('чужой, скрытый и незнакомый счётчику сайт — 404', () => {
    const status = (caller: ApiCaller, site: string) => {
      try {
        counterAnswer(testDb, caller, get({ site }), TODAY);
        return 200;
      } catch (e) {
        return (e as CounterError).status;
      }
    };
    expect(status(IT, 'fccoin.it')).toBe(404);
    expect(status(ALL, 'hidden.example')).toBe(404);
    expect(status(ALL, 'nobody.example')).toBe(404);
    expect(status(ALL, 'fccoin.it')).toBe(200);
    expect(status(ALL, 'fccoin.it\u0000')).toBe(404);
  });

  it('неверный период — 400', () => {
    expect(() => counterAnswer(testDb, ALL, get({ days: 'abc' }), TODAY)).toThrow(CounterError);
    try {
      counterAnswer(testDb, ALL, get({ days: 'abc' }), TODAY);
    } catch (e) {
      expect((e as CounterError).status).toBe(400);
    }
  });
});

describe('MCP site_counter', () => {
  it('инструмент есть и только читает', () => {
    expect(TOOLS.map((t) => t.name)).toContain('site_counter');
  });

  it('чужой сайт для ключа с областью — ошибка инструмента, не сбой', async () => {
    const res = (await handleRpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'site_counter', arguments: { site: 'fccoin.it' } } },
      IT
    )) as { result: { isError: boolean; content: { text: string }[] } };
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).toContain('недоступен');
  });

  it('список сайтов ключа', async () => {
    const res = (await handleRpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'site_counter', arguments: { start: '2026-11-01', end: '2026-11-30' } } },
      IT
    )) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(res.result.isError).toBeFalsy();
    const body = JSON.parse(res.result.content[0].text) as { sites: { site: string; checkouts: number }[] };
    expect(body.sites).toEqual([expect.objectContaining({ site: 'futcoin.it', checkouts: 2 })]);
  });
});

describe('файл CSV для «Кнопок»', () => {
  it('три раздела: сайты, страницы, нажатия; скрытый сайт не попадает', () => {
    const csv = counterCsv(testDb, { start: '2026-11-01', end: '2026-11-30' }, (h) => h !== 'hidden.example');
    const parts = csv.split('\n\n');
    expect(parts[0]).toContain('2026-11-01');
    expect(parts[1].split('\n').slice(0, 3)).toEqual([
      '# sites',
      'site,visits,bounces,views,entries,google,bing,search,ai,social,site_referrals,direct,utm,seconds,buttons,checkouts,checkout_sources',
      'futcoin.it,4,1,5,4,3,0,0,0,0,0,1,0,90,1,2,Google:1; Прямой заход:1'
    ]);
    expect(parts[2]).toContain('futcoin.it,/,4,4,3,1,90,1,1');
    expect(parts[2]).toContain('futcoin.it,/comprare-crediti-fc-27/,1,0,0,0,0,0,1');
    expect(parts[3]).toContain('futcoin.it,/,submit,/pagamento/,cassa,1');
    expect(parts[3]).toContain('futcoin.it,/,button,Ordina,#ordine,1');
    expect(csv).not.toContain('hidden.example');
  });
});
