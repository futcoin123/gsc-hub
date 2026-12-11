import { describe, it, expect } from 'vitest';
import { excelCell, excelCsv, excelDec } from '../src/lib/utils/excel-csv';
import { keyRows, siteRows, KEY_HEAD, SITE_HEAD } from '../src/lib/utils/keywords-csv';

describe('CSV для Excel', () => {
  it('«;» и кавычки, формулы экранируются, числа — нет', () => {
    expect(excelCell('a;b')).toBe('"a;b"');
    expect(excelCell('say "hi"')).toBe('"say ""hi"""');
    expect(excelCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(excelCell(-5)).toBe('-5');
    expect(excelCell(null)).toBe('');
    expect(excelDec(12.345)).toBe('12,3');
    expect(excelDec(null)).toBe('');
    expect(excelCsv([['a', 1]], 'Отчёт')).toBe('Отчёт\r\n\r\na;1\r\n');
  });
});

describe('«Ключи сайтов» файлом', () => {
  it('сайты: ключи карты, цифры Google, счётчик, закупки; без консоли — без цифр Google', () => {
    const rows = siteRows([
      {
        site: 'futcoin.it', label: 'futcoin', console: 'Ysolde', manual: false,
        map: { main: [{ key: 'crediti fc 27', volume: 1600, cc: 'IT' }], secondary: [{ key: 'crediti fifa 27', volume: 260, cc: 'IT' }] },
        impressions: 1200, clicks: 30, ctr: 0.025, position: 8.44, visits: 40, direct: 5, pay: 3,
        purchases: [{ name: '19-11-26', date: '2026-11-19', links: 2 }], languages: ['Italian'], geos: ['Italy']
      },
      { site: 'new.example', label: '', console: '', manual: true, map: null, impressions: 0, clicks: 0, ctr: 0, position: null, visits: 2, direct: 1, pay: 0, purchases: [], languages: [], geos: [] }
    ]);
    expect(rows[0]).toEqual(SITE_HEAD);
    expect(rows[1]).toEqual(['futcoin.it', 'futcoin', 'Ysolde', 'crediti fc 27 (1600)', 'crediti fifa 27 (260)', 1200, 30, '2,5', '8,4', 40, 5, 3, '19.11.2026 · 19-11-26 · 2 ссыл.', 'Italian', 'Italy', '']);
    expect(rows[2].slice(5, 9)).toEqual(['', '', '', '']);
    expect(rows[2][15]).toContain('нет в Search Console');
  });

  it('ключи: пометка карты, тип, переходы к оплате у ключа страницы с наибольшими кликами', () => {
    const rows = keyRows([
      {
        site: 'futcoin.it', label: 'futcoin',
        rows: [
          { query: 'crediti fc 27', page: 'https://futcoin.it/', position: 6.2, impressions: 500, clicks: 12, ctr: 0.024 },
          { query: 'comprare crediti fc 27', page: 'https://futcoin.it/', position: 9, impressions: 80, clicks: 2, ctr: 0.025 },
          { query: 'come fare crediti fc 27', page: 'https://futcoin.it/come-fare-crediti-fc-27/', position: 14, impressions: 90, clicks: 0, ctr: 0 }
        ],
        keyMap: [{ country: 'IT', url: '/', key: 'crediti fc 27', role: 'main', alts: [] }],
        checkouts: { '/': 4 }
      },
      { site: 'new.example', label: '', rows: [], keyMap: null, checkouts: {}, note: 'нет в Search Console — ключей Google нет' }
    ]);
    expect(rows[0]).toEqual(KEY_HEAD);
    expect(rows[1]).toEqual(['futcoin.it', 'futcoin', 'crediti fc 27', 'главный', '', 'https://futcoin.it/', '6,2', 500, 12, '2,4', 4, '']);
    // Переходы страницы — только у её ведущего ключа.
    expect(rows.find((r) => r[2] === 'comprare crediti fc 27')![10]).toBe('');
    expect(rows.map((r) => r[2])).toEqual(['Ключ', 'crediti fc 27', 'come fare crediti fc 27', 'comprare crediti fc 27', '']);
    expect(rows[4][11]).toContain('нет в Search Console');
  });
});
