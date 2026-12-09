#!/usr/bin/env node
// @ts-nocheck — скрипт для запуска руками; данные карты приходят без схемы.
// «Карта ключей FUT» и «Карта ключей WoW» → src/lib/key-map.enc.json
// (зашифровано для хаба, одним файлом на обе карты).
//
//   node scripts/key-map.mjs <карта FUT.html> <карта WoW.html> --hub <адрес хаба>
//
// Какая карта в файле, скрипт узнаёт сам: у карты WoW в данных есть site_list.
// Карту WoW хаб читает с 09.12.2026 (владелица: «почему тут нет ключей для
// сайта? … ты смотришь обновления карт сайтов? вов и фут»).
//
// Из карты берутся только её собственные пометки: у страниц сайтов «основной»
// (главный ключ сайта) и «второстепенный» — вид «Сайты» карты; плюс страницы
// из плана, которые уже внесены на сайт. К каждому ключу — его варианты из
// группы карты (Google считает их тем же запросом). Отдельно — headline:
// для строки сайта главный ключ и до 3 продающих второстепенных с запросами
// (вид «План», цифра «Сент.»; buildHeadline); его сервер берёт из каждой новой
// карты целиком.
//
// Репозиторий хаба открыт всем, поэтому карта лежит в нём зашифрованной
// открытым ключом хаба (/key-map/public-key): прочитать её может только
// сервер. Сервер берёт из карты только новые сайты — ключи сайта, который уже
// есть в хабе, не меняются (правило владелицы 09.11.2026).
import { createCipheriv, createHash, publicEncrypt, randomBytes, constants } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const OUT = fileURLToPath(new URL('../src/lib/key-map.enc.json', import.meta.url));

const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
const hostOf = (site) => site.split('/')[0].toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
/** «buy-fut-coins.com/de» → «/de»; у обычного сайта — ''. */
const prefixOf = (site) => {
  const i = site.indexOf('/');
  return i < 0 ? '' : site.slice(i).replace(/\/+$/, '');
};
function fullUrl(site, url, todo = '') {
  // «новая страница — сделана 09.11.2026 (/de/buy-ea-fc-27-coins/)»: адрес на сайте — в скобках.
  const real = /\((\/[^)\s]*)\)/.exec(todo)?.[1];
  if (real) return real;
  const p = prefixOf(site);
  if (!p || url === p + '/' || url.startsWith(p + '/')) return url;
  return p + url;
}

/** Данные карты из сохранённой страницы (тег <script id="data">). */
export function readMapHtml(html) {
  const m = /<script id="data" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('В файле нет данных карты (<script id="data">) — это точно страница «Карта ключей FUT»?');
  return JSON.parse(m[1]);
}

/**
 * Карта для хаба: { mapUpdated, hosts: { host: [{ country, url, key, role, alts }] } }.
 * role: 'main' — основной ключ сайта, 'secondary' — второстепенный.
 * @returns {{ mapUpdated: string | null, hosts: Record<string, { country: string, url: string, key: string, role: 'main' | 'secondary', alts: string[] }[]> }}
 */
export function buildKeyMap(data) {
  const hosts = {};
  const add = (host, page) => {
    const list = (hosts[host] ??= []);
    const same = list.find((p) => p.url === page.url && p.country === page.country);
    if (!same) {
      list.push(page);
      return page;
    }
    // Одна страница в обоих видах карты: роль из вида «Сайты», варианты — вместе.
    for (const a of [page.key, ...page.alts]) if (norm(a) !== same.key && !same.alts.includes(norm(a))) same.alts.push(norm(a));
    return same;
  };
  for (const c of data.countries ?? []) {
    const groups = new Map((c.groups ?? []).map((g) => [g.id, g]));
    const groupByHead = new Map((c.groups ?? []).map((g) => [norm(g.h), g]));
    const altsOf = (key, extra, g) => {
      const out = [];
      for (const a of [...(extra ?? []), ...((g?.r ?? []).map((r) => r[0]))]) {
        const n = norm(a);
        if (n && n !== norm(key) && !out.includes(n)) out.push(n);
      }
      return out;
    };
    for (const p of c.pages ?? []) {
      const r = String(p.role ?? '');
      const role = r.startsWith('основной') && !r.includes('бронь') ? 'main' : r.startsWith('второстепенный') ? 'secondary' : null;
      if (!role || !norm(p.key) || !p.url || p.url === '—') continue;
      add(hostOf(p.site), { country: c.id, url: fullUrl(p.site, p.url), key: norm(p.key), role, alts: altsOf(p.key, [], groups.get(p.gid) ?? groupByHead.get(norm(p.group))) });
    }
    for (const r of c.plan?.rows ?? []) {
      if (!String(r.status ?? '').startsWith('есть') || !norm(r.main)) continue;
      if (!/внесено|сделана/.test(String(r.todo ?? ''))) continue;
      const role = String(r.kind ?? '').startsWith('главная') ? 'main' : 'secondary';
      add(hostOf(r.site), { country: c.id, url: fullUrl(r.site, r.url, r.todo), key: norm(r.main), role, alts: altsOf(r.main, r.variants, groupByHead.get(norm(r.group))) });
    }
  }
  const sorted = {};
  for (const h of Object.keys(hosts).sort()) sorted[h] = hosts[h].sort((a, b) => (a.role === b.role ? a.url.localeCompare(b.url) : a.role === 'main' ? -1 : 1));
  return { mapUpdated: data.updated ?? null, hosts: sorted, topics: buildTopics(data), headline: buildHeadline(data) };
}

// Ключи сайта для строки сайта в «Ключах сайтов» (просьба владелицы
// 14.11.2026, уточнено 17.11.2026): главный ключ и только настоящие
// второстепенные — до трёх продающих, у которых есть запросы, с первой цифрой
// карты в скобках («Сент.» — запросов в Google за сентябрь 2026). Берётся вид
// «План» карты: страницы существующих сайтов, сделанные и внесённые. Гайды,
// инструкции и инфо-страницы (группа «И-», инфо) сюда не идут — по ним ссылки не
// покупают; ключи с нулём запросов — тоже.
export const HEADLINE_SECONDARY = 3;
const plain = (s) => norm(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/**
 * Запросы ключа в его группе карты: Сент., Ср. и Ahrefs (r[3]). Серая строка
 * группы («Google: один запрос») — тот же запрос, что строка выше: если у неё
 * цифры 0, берём цифры той строки. ahrefs null — в Ahrefs данных нет.
 */
function volumeOf(key, g) {
  const rows = g?.r ?? [];
  let best = null;
  rows.forEach((r, i) => {
    if (plain(r[0]) !== plain(key)) return;
    let up = null;
    if (!r[6]) for (let j = i - 1; j >= 0; j--) if (rows[j][6]) { up = rows[j]; break; }
    const pickNum = (k) => Number(r[k]) || Number(up?.[k]) || 0;
    const a = pickNum(3);
    const v = { volume: pickNum(1), avg: pickNum(2), ahrefs: a > 0 ? a : null };
    if (!best || v.volume > best.volume) best = v;
  });
  return best;
}
/** @returns {Record<string, { country: string, url: string, key: string, role: 'main' | 'secondary', volume: number, avg: number, ahrefs: number | null }[]>} */
export function buildHeadline(data) {
  const out = {};
  const pick = (country, list) => {
    const byHost = new Map();
    for (const x of list) (byHost.get(x.host) ?? byHost.set(x.host, []).get(x.host)).push(x);
    for (const [host, items] of byHost) {
      const main = items.filter((x) => x.role === 'main').slice(0, 1);
      const taken = new Set(main.map((m) => m.key));
      const secondary = [];
      for (const x of items.filter((y) => y.role === 'secondary' && y.com && y.volume > 0).sort((a, b) => b.volume - a.volume || a.key.localeCompare(b.key))) {
        if (taken.has(x.key) || secondary.length >= HEADLINE_SECONDARY) continue;
        taken.add(x.key);
        secondary.push(x);
      }
      if (!main.length && !secondary.length) continue;
      (out[host] ??= []).push(...[...main, ...secondary].map(({ url, key, role, volume, avg, ahrefs }) => ({ country, url, key, role, volume, avg, ahrefs: ahrefs ?? null })));
    }
  };
  for (const c of data.countries ?? []) {
    const groups = new Map((c.groups ?? []).map((g) => [g.id, g]));
    const groupByHead = new Map((c.groups ?? []).map((g) => [norm(g.h), g]));
    // Вид «План»: страницы ваших сайтов, которые уже есть на сайте.
    const planned = [];
    for (const r of c.plan?.rows ?? []) {
      if (!String(r.status ?? '').startsWith('есть') || r.done === false || !norm(r.main)) continue;
      const g = groupByHead.get(norm(r.group));
      planned.push({
        host: hostOf(r.site),
        url: fullUrl(r.site, r.url, r.todo),
        key: norm(r.main),
        role: String(r.kind ?? '').startsWith('главная') ? 'main' : 'secondary',
        volume: Number(r.sep) || 0,
        avg: Number(r.avg) || 0,
        ahrefs: volumeOf(r.main, g)?.ahrefs ?? null,
        com: g?.k === 'com'
      });
    }
    pick(c.id, planned);
    // Сайт, которого нет в «Плане», — по виду «Сайты» (основной / второстепенный).
    const inPlan = new Set(planned.map((x) => x.host));
    const pages = [];
    for (const p of c.pages ?? []) {
      const r = String(p.role ?? '');
      const role = r.startsWith('основной') && !r.includes('бронь') ? 'main' : r.startsWith('второстепенный') ? 'secondary' : null;
      const host = hostOf(p.site);
      if (!role || inPlan.has(host) || !norm(p.key) || !p.url || p.url === '—') continue;
      const v = volumeOf(p.key, groups.get(p.gid) ?? groupByHead.get(norm(p.group)));
      pages.push({ host, url: fullUrl(p.site, p.url), key: norm(p.key), role, volume: v?.volume ?? 0, avg: v?.avg ?? 0, ahrefs: v?.ahrefs ?? null, com: String(p.gid ?? '').startsWith('П') });
    }
    pick(c.id, pages);
  }
  return Object.fromEntries(Object.keys(out).sort().map((h) => [h, out[h]]));
}

// Ключи темы для ТЗ групп (колонка «Ключи гео», просьба владелицы 13.11.2026:
// «любые ключи на эту тему, как они звучат в стране»): главные фразы
// коммерческих групп о монетах, от частых к редким, без прошлых сезонов
// (fc 26, fifa 23…). Не больше TOPICS на страну.
export const TOPICS = 15;
const COIN_TOPICS = new Set(['Монеты', 'Монеты по платформе', 'Монеты: сумма']);
const OLD_SEASON = /\b(?:1\d|2[0-6])\b|\b20(?:1\d|2[0-6])\b/;
export function buildTopics(data) {
  const out = {};
  for (const c of data.countries ?? []) {
    const keys = [];
    for (const g of [...(c.groups ?? [])].sort((a, b) => (b.s ?? 0) - (a.s ?? 0))) {
      const h = norm(g.h);
      if (g.k !== 'com' || !COIN_TOPICS.has(g.t) || !h || OLD_SEASON.test(h) || keys.includes(h)) continue;
      keys.push(h);
      if (keys.length >= TOPICS) break;
    }
    if (keys.length) out[c.id] = keys;
  }
  return out;
}

// «Карта ключей WoW»: у каждого сайта (site_list) страницы rows — ключ
// страницы (main), его варианты (variants), страна (geo), запросов по Ahrefs в
// этой стране (v). Главная сайта (kind «главная сайта») — главный ключ сайта;
// остальные продающие страницы — второстепенные. Статьи и гайды (info) не
// берутся: по ним ссылки не покупают. Страница с role «sec» — вторая страница
// чужого ключа на этом сайте: в ключи сайта идёт, в строку сайта — нет (там
// только ключи, где сайт главный по карте).
const WOW_HOME = 'главная сайта';
const wowRows = (data) => {
  const out = [];
  for (const s of data.site_list ?? []) {
    const host = hostOf(String(s.domain ?? ''));
    if (!host) continue;
    for (const r of s.rows ?? []) {
      if (r.info || !norm(r.main) || !r.url || !r.geo) continue;
      out.push({ host, r, home: r.kind === WOW_HOME });
    }
  }
  return out;
};
const wowUpdated = (data) => (data.updated ? `WoW ${data.updated}` : 'WoW');
export function buildWowKeyMap(data) {
  const hosts = {};
  for (const { host, r, home } of wowRows(data)) {
    const list = (hosts[host] ??= []);
    const key = norm(r.main);
    if (list.some((p) => p.url === r.url && p.country === r.geo)) continue;
    const alts = [];
    for (const a of r.variants ?? []) {
      const n = norm(a);
      if (n && n !== key && !alts.includes(n)) alts.push(n);
    }
    list.push({ country: r.geo, url: r.url, key, role: home ? 'main' : 'secondary', alts, map: 'WoW' });
  }
  const sorted = {};
  for (const h of Object.keys(hosts).sort()) sorted[h] = hosts[h].sort((a, b) => (a.role === b.role ? a.url.localeCompare(b.url) : a.role === 'main' ? -1 : 1));
  return { mapUpdated: wowUpdated(data), hosts: sorted, topics: {}, headline: buildWowHeadline(data) };
}
/** Строка сайта по карте WoW: в каждой стране главная сайта и до 3 продающих страниц, где сайт главный, по запросам Ahrefs. */
export function buildWowHeadline(data) {
  const groups = new Map();
  for (const x of wowRows(data)) {
    const k = `${x.host}\t${x.r.geo}`;
    (groups.get(k) ?? groups.set(k, []).get(k)).push(x);
  }
  const out = {};
  for (const [k, items] of groups) {
    const [host, country] = k.split('\t');
    const v = (r) => Number(r.v) || 0;
    const entry = (r, role) => ({ country, url: r.url, key: norm(r.main), role, volume: v(r), avg: v(r), ahrefs: v(r) || null, map: 'WoW' });
    const main = items.filter((x) => x.home).slice(0, 1).map((x) => entry(x.r, 'main'));
    const taken = new Set(main.map((m) => m.key));
    const secondary = [];
    for (const { r } of items.filter((x) => !x.home && x.r.role === 'main' && v(x.r) > 0).sort((a, b) => v(b.r) - v(a.r) || norm(a.r.main).localeCompare(norm(b.r.main)))) {
      if (taken.has(norm(r.main)) || secondary.length >= HEADLINE_SECONDARY) continue;
      taken.add(norm(r.main));
      secondary.push(entry(r, 'secondary'));
    }
    if (main.length || secondary.length) (out[host] ??= []).push(...main, ...secondary);
  }
  return Object.fromEntries(Object.keys(out).sort().map((h) => [h, out[h]]));
}

/** Карта по данным страницы: FUT или WoW (у WoW есть site_list). */
export const buildAnyKeyMap = (data) => (Array.isArray(data?.site_list) ? buildWowKeyMap(data) : buildKeyMap(data));

/**
 * Несколько карт в одну для хаба. Сайт, который есть в двух картах, берётся из
 * первой; ключи темы — только из карт, где они есть (FUT).
 */
export function mergeKeyMaps(maps) {
  const hosts = {};
  const headline = {};
  const topics = {};
  for (const m of maps) {
    for (const [h, pages] of Object.entries(m.hosts ?? {})) if (!hosts[h]) hosts[h] = pages;
    for (const [h, keys] of Object.entries(m.headline ?? {})) if (!headline[h]) headline[h] = keys;
    for (const [c, keys] of Object.entries(m.topics ?? {})) if (!topics[c]) topics[c] = keys;
  }
  const sortObj = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  return { mapUpdated: maps.map((m) => m.mapUpdated).filter(Boolean).join(' · ') || null, hosts: sortObj(hosts), topics: topics, headline: sortObj(headline) };
}

export const fingerprint = (pem) => createHash('sha256').update(pem.trim()).digest('hex').slice(0, 16);
export const mapHash = (map) => createHash('sha256').update(JSON.stringify(map)).digest('hex');

/** RSA-OAEP (SHA-256) прячет ключ AES-256-GCM, им зашифрована карта. */
export function encryptKeyMap(map, publicKeyPem) {
  const plain = Buffer.from(JSON.stringify(map), 'utf8');
  const aes = randomBytes(32);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', aes, iv);
  const data = Buffer.concat([c.update(plain), c.final()]);
  const key = publicEncrypt({ key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aes);
  return {
    v: 1,
    hash: mapHash(map),
    pub: fingerprint(publicKeyPem),
    key: key.toString('base64'),
    iv: iv.toString('base64'),
    tag: c.getAuthTag().toString('base64'),
    data: data.toString('base64')
  };
}

async function main(argv) {
  const hubArg = argv.indexOf('--hub');
  const files = argv.filter((a, i) => !a.startsWith('--') && !(hubArg >= 0 && i === hubArg + 1));
  const hub = (hubArg >= 0 ? argv[hubArg + 1] : process.env.HUB_URL ?? '').replace(/\/+$/, '');
  if (!files.length || !hub) {
    console.error('Запуск: node scripts/key-map.mjs <карта FUT.html> <карта WoW.html> --hub https://адрес-хаба');
    process.exit(2);
  }
  const datas = files.map((f) => readMapHtml(readFileSync(f, 'utf8')));
  // Строка сайта берётся из каждой новой карты целиком: без одной из карт её
  // сайты пропали бы из «Ключей сайтов». Поэтому нужны обе.
  const wow = datas.filter((d) => Array.isArray(d?.site_list)).length;
  if (wow !== 1 || datas.length - wow !== 1) {
    console.error(`Нужны обе карты, по одному файлу: «Карта ключей FUT» и «Карта ключей WoW» (передано FUT: ${datas.length - wow}, WoW: ${wow}).`);
    process.exit(2);
  }
  const map = mergeKeyMaps([...datas.filter((d) => !Array.isArray(d?.site_list)), ...datas.filter((d) => Array.isArray(d?.site_list))].map(buildAnyKeyMap));
  const res = await fetch(`${hub}/key-map/public-key`);
  if (!res.ok) throw new Error(`Хаб не отдал открытый ключ: HTTP ${res.status}`);
  const hubState = await res.json();
  const pem = hubState.publicKey;
  const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
  const hosts = Object.keys(map.hosts);
  console.log(`Карта от ${map.mapUpdated}: ${hosts.length} сайтов, ${hosts.reduce((a, h) => a + map.hosts[h].length, 0)} страниц с ключами.`);
  for (const [c, keys] of Object.entries(map.topics)) console.log(`  ключи темы ${c}: ${keys.length} (${keys.slice(0, 4).join(', ')}…)`);
  const vol = (x) => `${x.key} (${x.volume})`;
  for (const [h, keys] of Object.entries(map.headline)) {
    const main = keys.filter((x) => x.role === 'main');
    const sec = keys.filter((x) => x.role === 'secondary');
    console.log(`  ${h}: главный ${main.map(vol).join(' · ') || '—'}${sec.length ? `; второстепенные ${sec.map(vol).join(', ')}` : ''}`);
  }
  if (prev?.v === 1 && prev.hash === mapHash(map) && prev.pub === fingerprint(pem)) {
    console.log('Карта не изменилась — файл не трогаю.');
    return;
  }
  writeFileSync(OUT, JSON.stringify(encryptKeyMap(map, pem)) + '\n');
  console.log(`Записано: ${OUT}. В хабе уже есть сайтов: ${hubState.hosts ?? 0} (их ключи не меняются).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
