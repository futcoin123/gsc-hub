<script lang="ts">
  // Dashboard — все сайты таблицей, строка на сайт (просьба владелицы 13.11.2026:
  // карточки занимали место и мешали сравнивать). Сортировка по любой колонке —
  // видно, какой сайт упал, какой поднялся; изменения — к прошлому периоду или
  // к выбранным датам; закупки ссылок; звёздочка — сайт в избранном (наверху).
  // График — по раскрытию строки (при периоде длиннее дня).
  import PeriodNote from '$lib/components/PeriodNote.svelte';
  import SortTh from '$lib/components/SortTh.svelte';
  import SiteLabel from '$lib/components/SiteLabel.svelte';
  import { TableSort } from '$lib/table-sort.svelte';
  import { useLabels, labelOf } from '$lib/site-labels.svelte';
  import { labelKey } from '$lib/utils/site-label';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { siteHref, siteDomain } from '$lib/utils/site';
  import { SERIES } from '$lib/chart-theme';
  import type { PageData } from './$types';
  import { selecting } from '$lib/utils/selecting';

  let { data }: { data: PageData } = $props();
  $effect.pre(() => useLabels(data.labels));

  type Entry = PageData['entries'][number];
  type DailyRow = Entry['current'][number];
  const hostOf = (e: Entry) => labelKey(e.siteUrl);
  const keyOf = (e: Entry) => `${e.accountId}|${e.siteUrl}`;

  // ── Избранное: в панели, у каждого пользователя своё ──
  let favs = $state<Set<string>>(new Set());
  $effect.pre(() => {
    favs = new Set(data.favorites);
  });
  async function postFavs(body: unknown) {
    try {
      const r = await fetch('/dashboard/favorites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (r.ok) favs = new Set(((await r.json()) as { favorites: string[] }).favorites);
    } catch {
      /* звёздочка останется до перезагрузки */
    }
  }
  function toggleFav(e: Entry) {
    const h = hostOf(e);
    const on = !favs.has(h);
    const next = new Set(favs);
    if (on) next.add(h);
    else next.delete(h);
    favs = next;
    postFavs({ site: e.siteUrl, on });
  }

  // ── Скрытые сайты (общий список с /properties): внизу, свёрнуто ──
  let hidden = $state<Set<string>>(new Set());
  async function unhide(e: Entry) {
    const next = new Set(hidden);
    next.delete(keyOf(e));
    hidden = next;
    try {
      await fetch('/properties/hidden-sites', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: e.accountId, site: e.siteUrl }) });
    } catch {
      /* вернётся при следующей загрузке */
    }
  }

  onMount(() => {
    // Звёзды, которые раньше жили в браузере, — переносим в панель один раз.
    try {
      const old = JSON.parse(localStorage.getItem('gsc-hub:favs') ?? '[]') as string[];
      if (old.length) postFavs({ add: old.map((k) => k.slice(k.indexOf('|') + 1)) }).then(() => localStorage.removeItem('gsc-hub:favs'));
    } catch {
      /* пустое или битое — нечего переносить */
    }
    fetch('/properties/hidden-sites')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { hidden: string[] }) => (hidden = new Set(j.hidden)))
      .catch(() => {});
  });

  // ── С чем сравниваем ──
  const shiftDay = (iso: string, n: number) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const fd = (iso: string) => iso.split('-').reverse().join('.');
  const period = $derived((page.data as { period?: { startDate: string; endDate: string; days: number } }).period ?? null);
  const cmpRange = $derived.by(() => {
    if (data.cmp.start && data.cmp.end) return { start: data.cmp.start, end: data.cmp.end };
    if (!period) return null;
    const end = shiftDay(period.startDate, -1);
    return { start: shiftDay(end, -(period.days - 1)), end };
  });
  const cmpLabel = $derived(cmpRange ? (cmpRange.start === cmpRange.end ? fd(cmpRange.start) : `${fd(cmpRange.start)} – ${fd(cmpRange.end)}`) : '');
  // «Сегодня» сравнивается с теми же часами дня сравнения: Google — до часа,
  // который он уже выложил за сегодня; счётчик — до того же времени вчера.
  const hm = (ms: number) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
  const sameHoursNote = $derived(
    data.sameHoursUntil !== null && data.sameHoursUntil !== undefined
      ? `, те же часы: Google до ${String(data.sameHoursUntil).padStart(2, '0')}:00${data.counterUntil ? `, счётчик до ${hm(data.counterUntil)}` : ''}`
      : data.counterUntil ? `, счётчик — до ${hm(data.counterUntil)}` : ''
  );
  let customDate = $state('');
  function setCmp(v: string) {
    const q = new URLSearchParams(page.url.searchParams);
    if (v === 'prev') q.delete('cmp');
    else q.set('cmp', v);
    goto(`?${q}`, { keepFocus: true, noScroll: true });
  }

  // ── Цифры строки ──
  const pct = (cur: number, prev: number): number | null => (prev ? Math.round(((cur - prev) / prev) * 100) : cur ? null : 0);
  /** Позиция: плюс — поднялся (место стало меньше). */
  const posMove = (cur: number, prev: number): number | null => (cur && prev ? Math.round((prev - cur) * 10) / 10 : null);
  function figures(e: Entry) {
    const c = e.currentTotals, p = e.previousTotals;
    return {
      clicks: c.clicks,
      dClicks: data.comparable ? c.clicks - p.clicks : null,
      pClicks: data.comparable ? pct(c.clicks, p.clicks) : null,
      impr: c.impressions,
      dImpr: data.comparable ? c.impressions - p.impressions : null,
      pImpr: data.comparable ? pct(c.impressions, p.impressions) : null,
      ctr: c.impressions ? c.ctr : null,
      pos: c.position || null,
      dPos: data.comparable ? posMove(c.position, p.position) : null,
      // Входы не из Google и не прямые (счётчик на сайте): Bing, другие
      // поисковики, ИИ, другие сайты и соцсети — и их сумма с изменением.
      eg: e.ext.g,
      dEg: e.ext.g - e.extPrev.g,
      pEg: pct(e.ext.g, e.extPrev.g),
      eb: e.ext.b,
      es: e.ext.s,
      eai: e.ext.ai,
      eo: e.ext.o,
      ext: extSum(e.ext),
      dExt: extSum(e.ext) - extSum(e.extPrev),
      pExt: pct(extSum(e.ext), extSum(e.extPrev)),
      // Прямые заходы по счётчику — отдельно, в «Всего не из Google» не входят.
      ed: e.ext.d,
      dEd: e.ext.d - e.extPrev.d,
      pEd: pct(e.ext.d, e.extPrev.d)
    };
  }
  // «Всего не из Google»: Google (g) сюда не входит.
  const extSum = (x: { b: number; s: number; ai: number; o: number }) => x.b + x.s + x.ai + x.o;

  type K = 'site' | 'clicks' | 'dClicks' | 'eg' | 'impr' | 'dImpr' | 'ctr' | 'pos' | 'dPos' | 'eb' | 'es' | 'eai' | 'eo' | 'ext' | 'ed' | 'buy';
  const sort = new TableSort<K>('clicks', -1, ['clicks', 'dClicks', 'eg', 'impr', 'dImpr', 'ctr', 'dPos', 'eb', 'es', 'eai', 'eo', 'ext', 'ed', 'buy']);
  const sortValue = (e: Entry, k: K): string | number | null => {
    if ((e.error || e.manual) && !['site', 'buy', 'eg', 'eb', 'es', 'eai', 'eo', 'ext', 'ed'].includes(k)) return null;
    if (k === 'site') return siteDomain(e.siteUrl);
    if (k === 'buy') return e.buys[0]?.date ?? null;
    return figures(e)[k];
  };
  const visible = $derived(data.entries.filter((e) => !hidden.has(keyOf(e))));
  // Избранные — всегда наверху, в том же порядке сортировки.
  const rows = $derived.by(() => {
    const sorted = sort.apply(visible, sortValue);
    return [...sorted.filter((e) => favs.has(hostOf(e))), ...sorted.filter((e) => !favs.has(hostOf(e)))];
  });
  const hiddenRows = $derived(data.entries.filter((e) => hidden.has(keyOf(e))));

  const totals = $derived.by(() => {
    let c = 0, i = 0, pc = 0, pi = 0, pw = 0, ppw = 0;
    const ext = { g: 0, b: 0, s: 0, ai: 0, o: 0, d: 0 }, extPrev = { g: 0, b: 0, s: 0, ai: 0, o: 0, d: 0 };
    for (const e of visible) {
      for (const k of ['g', 'b', 's', 'ai', 'o', 'd'] as const) {
        ext[k] += e.ext[k];
        extPrev[k] += e.extPrev[k];
      }
      if (e.error) continue;
      c += e.currentTotals.clicks;
      i += e.currentTotals.impressions;
      pc += e.previousTotals.clicks;
      pi += e.previousTotals.impressions;
      pw += e.currentTotals.position * e.currentTotals.impressions;
      ppw += e.previousTotals.position * e.previousTotals.impressions;
    }
    const pos = i ? pw / i : 0, ppos = pi ? ppw / pi : 0;
    return {
      clicks: c, dClicks: data.comparable ? c - pc : null, pClicks: data.comparable ? pct(c, pc) : null,
      impr: i, dImpr: data.comparable ? i - pi : null, pImpr: data.comparable ? pct(i, pi) : null,
      ctr: i ? c / i : null, pos: pos || null, dPos: data.comparable ? posMove(pos, ppos) : null,
      ext, ext_: extSum(ext), dExt: extSum(ext) - extSum(extPrev), pExt: pct(extSum(ext), extSum(extPrev)),
      dEd: ext.d - extPrev.d, pEd: pct(ext.d, extPrev.d)
    };
  });

  // ── Отчёт файлом (владелица 10.12.2026: «дай тут возможность скачать
  // отчёт»): та же таблица, что на экране, — период, сравнение, порядок строк
  // (избранные наверху), итог; скрытые сайты не попадают. CSV через «;» и с
  // запятой в дробях — открывается в Excel с русской локалью как есть.
  const periodLabel = $derived(period ? (period.startDate === period.endDate ? fd(period.startDate) : `${fd(period.startDate)} – ${fd(period.endDate)}`) : '');
  function downloadCsv() {
    const cell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      const safe = /^[=+\-@]/.test(s) && !/^[+-]?\d/.test(s) ? `'${s}` : s;
      return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const dec = (n: number | null, digits = 1) => (n === null ? '' : n.toFixed(digits).replace('.', ','));
    const cmp = data.comparable;
    const head = [
      'Сайт', 'Метка', 'Клики', '± клики', '± клики %', 'Из Google (счётчик)', '± из Google', 'Показы', '± показы', '± показы %', 'CTR %', 'Позиция', '± позиция (плюс — поднялся)',
      'Bing', 'Др. поиск', 'ИИ', 'Др. сайты', 'Всего не из Google', '± не из Google', 'Прямые', '± прямые', 'Последняя закупка ссылок', 'Примечание'
    ];
    const line = (e: Entry) => {
      const f = figures(e);
      const gsc = !e.manual && !e.error;
      const last = e.buys[0];
      return [
        siteDomain(e.siteUrl), labelOf(e.siteUrl) ?? '', gsc ? f.clicks : '', gsc && cmp ? f.dClicks : '', gsc && cmp ? f.pClicks : '', f.eg, f.dEg,
        gsc ? f.impr : '', gsc && cmp ? f.dImpr : '', gsc && cmp ? f.pImpr : '', gsc ? dec(f.ctr === null ? null : f.ctr * 100) : '', gsc ? dec(f.pos) : '', gsc && cmp ? dec(f.dPos) : '',
        f.eb, f.es, f.eai, f.eo, f.ext, f.dExt, f.ed, f.dEd,
        last ? `${fd(last.date)} · ${last.qty} ссыл. · ${last.name}${e.buys.length > 1 ? ` (всего закупок ${e.buys.length})` : ''}` : '',
        e.manual ? 'нет в Search Console — только счётчик на сайте' : e.error ? `Google не ответил: ${e.error.slice(0, 200)}` : favs.has(hostOf(e)) ? 'в избранном' : ''
      ].map(cell).join(';');
    };
    const t = totals;
    const total = [
      `Итого · ${visible.length} сайтов`, '', t.clicks, cmp ? t.dClicks : '', cmp ? t.pClicks : '', t.ext.g, '', t.impr, cmp ? t.dImpr : '', cmp ? t.pImpr : '',
      dec(t.ctr === null ? null : t.ctr * 100), dec(t.pos), cmp ? dec(t.dPos) : '', t.ext.b, t.ext.s, t.ext.ai, t.ext.o, t.ext_, t.dExt, t.ext.d, t.dEd, '', ''
    ].map(cell).join(';');
    const title = cell(`Dashboard · период ${periodLabel}${cmp && cmpLabel ? ` · изменения к ${cmpLabel}${sameHoursNote}` : ''} · выгружено ${new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }).format(new Date())} (Берлин)`);
    const csv = [title, '', head.map(cell).join(';'), total, ...rows.map(line)].join('\r\n') + '\r\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `dashboard-${period ? (period.startDate === period.endDate ? period.startDate : `${period.startDate}_${period.endDate}`) : 'period'}${cmp && cmpRange ? `-vs-${cmpRange.start === cmpRange.end ? cmpRange.start : `${cmpRange.start}_${cmpRange.end}`}` : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ── Раскрытая строка: график ──
  let open = $state<Set<string>>(new Set());
  const canOpen = $derived(data.days > 1);
  function toggleOpen(e: Entry) {
    if (!canOpen) return;
    const k = keyOf(e);
    const n = new Set(open);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    open = n;
  }

  const nf = new Intl.NumberFormat('ru-RU');
  const fmt = (n: number) => nf.format(Math.round(n));
  const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n))}`;
  function siteDetailHref(e: Entry) {
    if (e.manual) return '/clicks';
    return `/properties/${encodeURIComponent(e.siteUrl)}?acc=${encodeURIComponent(e.accountId)}`;
  }

  // ── График: клики и показы — каждая линия в своём масштабе, позиция —
  // лучшее место наверху; сравниваемый период — пунктиром. ──
  const W = 100, H = 40;
  function seriesPath(rs: DailyRow[], key: 'clicks' | 'impressions'): string {
    if (!rs.length) return '';
    const vals = rs.map((r) => r[key]);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const yOf = (v: number) => (hi === lo ? H / 2 : H * 0.92 - ((v - lo) / (hi - lo)) * H * 0.84);
    const step = rs.length > 1 ? W / (rs.length - 1) : 0;
    return rs.map((r, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(2)},${yOf(r[key]).toFixed(2)}`).join(' ');
  }
  function areaPath(rs: DailyRow[]): string {
    const line = seriesPath(rs, 'clicks');
    if (!line) return '';
    const step = rs.length > 1 ? W / (rs.length - 1) : 0;
    return `${line} L${((rs.length - 1) * step).toFixed(2)},${H} L0,${H} Z`;
  }
  function posPath(rs: DailyRow[]): string {
    const vals = rs.filter((r) => r.impressions > 0 && r.position > 0).map((r) => r.position);
    if (!vals.length) return '';
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const yOf = (v: number) => (hi === lo ? H / 2 : H * 0.08 + ((v - lo) / (hi - lo)) * H * 0.84);
    const step = rs.length > 1 ? W / (rs.length - 1) : 0;
    let d = '', on = false;
    rs.forEach((r, i) => {
      if (!(r.impressions > 0 && r.position > 0)) return void (on = false);
      d += `${on ? ' L' : ' M'}${(i * step).toFixed(2)},${yOf(r.position).toFixed(2)}`;
      on = true;
    });
    return d.trim();
  }
  /** Входы по счётчику в форме строки графика: клики — из Google, показы — не из Google. */
  const asRow = (d: { date: string; g: number; other: number }): DailyRow => ({ date: d.date, clicks: d.g, impressions: d.other, ctr: 0, position: 0 });
  function eventX(rs: DailyRow[], date: string): number | null {
    if (!rs.length) return null;
    let i = rs.findIndex((r) => r.date >= date);
    if (i === -1) i = rs.length - 1;
    return Math.min(W, Math.max(0, i * (rs.length > 1 ? W / (rs.length - 1) : 0)));
  }
</script>

<svelte:head><title>Dashboard — gsc-hub</title></svelte:head>

{#snippet delta(d: number | null, p: number | null)}
  {#if d === null}
    <span class="text-ink-4">—</span>
  {:else if d === 0}
    <span class="text-ink-3">0</span>
  {:else}
    <span class="pii whitespace-nowrap {d > 0 ? 'text-up' : 'text-dn'}">{signed(d)}{#if p !== null && p !== 0}<span class="ml-1 text-[11px] opacity-80">{p > 0 ? '+' : '−'}{Math.abs(p)}%</span>{/if}</span>
  {/if}
{/snippet}

{#snippet posDelta(d: number | null)}
  {#if d === null}
    <span class="text-ink-4">—</span>
  {:else if d === 0}
    <span class="text-ink-3">0</span>
  {:else}
    <span class="pii whitespace-nowrap {d > 0 ? 'text-up' : 'text-dn'}" title={d > 0 ? `Поднялся на ${d}` : `Опустился на ${Math.abs(d)}`}>{d > 0 ? '▲' : '▼'}{Math.abs(d)}</span>
  {/if}
{/snippet}

{#snippet buysCell(e: Entry)}
  {@const last = e.buys[0]}
  {#if !last}
    <span class="text-ink-4">—</span>
  {:else}
    <a class="whitespace-nowrap hover:text-acc hover:underline" href={last.href} title="{last.href.startsWith('/manual-sites') ? 'Кампания «Без консоли»' : 'Группа'} {last.name}: {last.anchors.join(', ')}. Нажмите — что изменилось после закупки">{fd(last.date)} · {last.qty} ссыл.</a>
    {#if e.buys.length > 1}
      <details class="relative inline-block">
        <summary class="ml-1 cursor-pointer list-none rounded bg-sunk px-1 text-[10px] text-ink-2" title="Все закупки ссылок на этот сайт">ещё {e.buys.length - 1}</summary>
        <ul class="absolute right-0 z-20 mt-1 min-w-[16rem] rounded border border-line bg-pane p-1 text-left shadow-lg">
          {#each e.buys as b (b.key)}
            <li><a class="block whitespace-nowrap rounded px-2 py-0.5 hover:bg-sunk" href={b.href} title={b.anchors.join(', ')}>{fd(b.date)} · {b.qty} ссыл. · {b.name}</a></li>
          {/each}
        </ul>
      </details>
    {/if}
  {/if}
{/snippet}

{#snippet row(e: Entry, dim: boolean)}
  {@const f = figures(e)}
  {@const isOpen = open.has(keyOf(e))}
  {@const domain = siteDomain(e.siteUrl)}
  <tr class="{canOpen ? 'cursor-pointer' : ''} {dim ? 'opacity-60' : ''}" class:is-selected={isOpen} onclick={() => !selecting() && toggleOpen(e)}>
    <td class="w-8 text-center" onclick={(ev) => ev.stopPropagation()}>
      {#if dim}
        <button type="button" class="btn btn-ghost btn-sm text-xs" title="Вернуть сайт в таблицу" onclick={() => unhide(e)}>вернуть</button>
      {:else}
        <button type="button" class="fav {favs.has(hostOf(e)) ? 'is-on' : ''}" aria-pressed={favs.has(hostOf(e))} title={favs.has(hostOf(e)) ? 'Убрать из избранного' : 'В избранное — сайт будет наверху таблицы'} onclick={() => toggleFav(e)}>
          <svg viewBox="0 0 24 24" class="h-4 w-4" fill={favs.has(hostOf(e)) ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" /></svg>
        </button>
      {/if}
    </td>
    <td class="font-semibold text-ink">
      <span class="flex items-center gap-1.5">
        {#if canOpen}<svg viewBox="0 0 16 16" class="h-3 w-3 shrink-0 text-ink-4 transition-transform {isOpen ? 'rotate-90' : ''}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>{/if}
        <a class="pii hover:text-acc hover:underline" href={siteDetailHref(e)} onclick={(ev) => ev.stopPropagation()} title={e.manual ? 'Сайта нет в Search Console — данные счётчика на сайте: «Кнопки»' : 'Страница сайта в хабе: графики, страницы, ключи'}>{domain}</a>
        <span onclick={(ev) => ev.stopPropagation()} role="presentation"><SiteLabel site={e.siteUrl} /></span>
        <a class="inline-flex rounded p-0.5 text-ink-4 hover:bg-sunk hover:text-acc" href={siteHref(e.siteUrl)} target="_blank" rel="noopener noreferrer" title="Открыть сайт (в новой вкладке)" aria-label="Открыть сайт {domain}" onclick={(ev) => ev.stopPropagation()}><svg viewBox="0 0 16 16" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.5 3.5 7 9"/></svg></a>
      </span>
    </td>
    {#if e.manual}
      <!-- Сайт без Search Console: прогресс — входы по счётчику на сайте. -->
      <td colspan="2" class="text-xs text-ink-4" title="Сайта нет в Search Console: кликов, показов и позиций Google нет. Прогресс — по счётчику на сайте: входы из Google (с изменением) и не из Google; график — по раскрытию строки">без консоли</td>
      <td class="num app-num pii"><span class={f.eg ? '' : 'text-ink-4'}>{fmt(f.eg)}</span> {#if f.dEg}{@render delta(f.dEg, f.pEg)}{/if}</td>
      <td colspan="5" class="text-xs text-ink-4">нет в Search Console</td>
    {:else if e.error}
      <td colspan="2" class="pii text-xs text-bad" title={e.error}>Google не ответил</td>
      <td class="num app-num pii {f.eg ? '' : 'text-ink-4'}">{fmt(f.eg)}</td>
      <td colspan="5" class="pii text-xs text-bad" title={e.error}>{e.error.slice(0, 80)}</td>
    {:else}
      <td class="num app-num pii font-semibold">{fmt(f.clicks)}</td>
      <td class="num app-num">{@render delta(f.dClicks, f.pClicks)}</td>
      <td class="num app-num pii {f.eg ? '' : 'text-ink-4'}">{fmt(f.eg)}</td>
      <td class="num app-num pii">{fmt(f.impr)}</td>
      <td class="num app-num">{@render delta(f.dImpr, f.pImpr)}</td>
      <td class="num app-num pii">{f.ctr === null ? '—' : (f.ctr * 100).toFixed(1) + '%'}</td>
      <td class="num app-num pii">{f.pos === null ? '—' : f.pos.toFixed(1)}</td>
      <td class="num app-num">{@render posDelta(f.dPos)}</td>
    {/if}
    <td class="num app-num pii {f.eb ? '' : 'text-ink-4'}">{fmt(f.eb)}</td>
    <td class="num app-num pii {f.es ? '' : 'text-ink-4'}">{fmt(f.es)}</td>
    <td class="num app-num pii {f.eai ? '' : 'text-ink-4'}">{fmt(f.eai)}</td>
    <td class="num app-num pii {f.eo ? '' : 'text-ink-4'}">{fmt(f.eo)}</td>
    <td class="num app-num pii"><span class={f.ext ? 'font-semibold' : 'text-ink-4'}>{fmt(f.ext)}</span> {#if f.dExt}{@render delta(f.dExt, f.pExt)}{/if}</td>
    <td class="num app-num pii"><span class={f.ed ? '' : 'text-ink-4'}>{fmt(f.ed)}</span> {#if f.dEd}{@render delta(f.dEd, f.pEd)}{/if}</td>
    <td class="text-xs" onclick={(ev) => ev.stopPropagation()}>{@render buysCell(e)}</td>
  </tr>
  {#if isOpen && e.manual && e.counter}
    {@const cur = e.counter.cur.map(asRow)}
    {@const prev = e.counter.prev.map(asRow)}
    <tr class="bg-sunk hover:bg-sunk">
      <td></td>
      <td colspan="16" class="py-2 pr-3">
        <div class="mb-1 flex flex-wrap items-center gap-3 text-[11px] text-ink-3">
          <span>По счётчику на сайте (Search Console у сайта нет):</span>
          <span class="flex items-center gap-1"><i class="inline-block h-0.5 w-3 rounded-full" style:background={SERIES.clicks}></i>входы из Google</span>
          <span class="flex items-center gap-1"><i class="inline-block h-0.5 w-3 rounded-full" style:background={SERIES.impr}></i>входы не из Google (Bing, ИИ, другие сайты)</span>
          {#if prev.length}<span class="flex items-center gap-1"><i class="inline-block w-3 border-t border-dashed" style:border-color={SERIES.prev}></i>{cmpLabel}</span>{/if}
          {#if cur.length}<span class="ml-auto">{fd(cur[0].date)} – {fd(cur[cur.length - 1].date)}</span>{/if}
        </div>
        <svg viewBox="0 0 {W} {H}" class="h-28 w-full" preserveAspectRatio="none" aria-hidden="true">
          {#if prev.length}
            <path d={seriesPath(prev, 'clicks')} fill="none" stroke={SERIES.prev} stroke-width="1.25" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" />
          {/if}
          <path d={seriesPath(cur, 'impressions')} fill="none" stroke={SERIES.impr} stroke-width="1" vector-effect="non-scaling-stroke" />
          <path d={areaPath(cur)} fill={SERIES.clicks} fill-opacity="0.08" />
          <path d={seriesPath(cur, 'clicks')} fill="none" stroke={SERIES.clicks} stroke-width="1.6" vector-effect="non-scaling-stroke" />
          {#each e.events as ev (ev.id)}
            {@const ex = eventX(cur, ev.date)}
            {#if ex !== null}<line x1={ex} x2={ex} y1="1" y2={H - 1} stroke={ev.color} stroke-width="1.25" vector-effect="non-scaling-stroke"><title>{ev.label} · {ev.date}</title></line>{/if}
          {/each}
        </svg>
      </td>
    </tr>
  {:else if isOpen && !e.error}
    <tr class="bg-sunk hover:bg-sunk">
      <td></td>
      <td colspan="16" class="py-2 pr-3">
        <div class="mb-1 flex flex-wrap items-center gap-3 text-[11px] text-ink-3">
          <span class="flex items-center gap-1"><i class="inline-block h-0.5 w-3 rounded-full" style:background={SERIES.clicks}></i>клики</span>
          <span class="flex items-center gap-1"><i class="inline-block h-0.5 w-3 rounded-full" style:background={SERIES.impr}></i>показы</span>
          <span class="flex items-center gap-1"><i class="inline-block h-0.5 w-3 rounded-full bg-ink"></i>позиция (выше — лучше)</span>
          {#if data.comparable && e.previous.length}<span class="flex items-center gap-1"><i class="inline-block w-3 border-t border-dashed" style:border-color={SERIES.prev}></i>{cmpLabel}</span>{/if}
          {#if e.current.length}<span class="ml-auto">{fd(e.current[0].date)} – {fd(e.current[e.current.length - 1].date)}</span>{/if}
        </div>
        <svg viewBox="0 0 {W} {H}" class="h-28 w-full" preserveAspectRatio="none" aria-hidden="true">
          {#if data.comparable && e.previous.length}
            <path d={seriesPath(e.previous, 'impressions')} fill="none" stroke={SERIES.prev} stroke-width="1" stroke-opacity="0.6" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" />
            <path d={seriesPath(e.previous, 'clicks')} fill="none" stroke={SERIES.prev} stroke-width="1.25" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" />
          {/if}
          <path d={seriesPath(e.current, 'impressions')} fill="none" stroke={SERIES.impr} stroke-width="1" vector-effect="non-scaling-stroke" />
          <path d={areaPath(e.current)} fill={SERIES.clicks} fill-opacity="0.08" />
          <path d={seriesPath(e.current, 'clicks')} fill="none" stroke={SERIES.clicks} stroke-width="1.6" vector-effect="non-scaling-stroke" />
          <path class="text-ink" d={posPath(e.current)} fill="none" stroke="currentColor" stroke-width="1.1" stroke-opacity="0.75" vector-effect="non-scaling-stroke" />
          {#each e.events as ev (ev.id)}
            {@const ex = eventX(e.current, ev.date)}
            {#if ex !== null}<line x1={ex} x2={ex} y1="1" y2={H - 1} stroke={ev.color} stroke-width="1.25" vector-effect="non-scaling-stroke"><title>{ev.label} · {ev.date}</title></line>{/if}
          {/each}
        </svg>
      </td>
    </tr>
  {/if}
{/snippet}

<main class="page">
  <header class="app-toolbar">
    <div class="app-toolbar-left">
      <h1 class="app-pagetitle">Dashboard</h1>
    </div>
    <div class="app-toolbar-right">
      <PeriodNote note={data.comparable && cmpLabel ? `изменения — к ${cmpLabel}${sameHoursNote}` : ''} />
      <div class="app-segmented" title="С чем сравнивать выбранный период: колонки «±» и пунктир на графике">
        <span class="app-segmented-label">Сравнить с</span>
        <button type="button" class:is-active={data.cmp.key === 'prev'} onclick={() => setCmp('prev')} title="Прошлый период той же длины, сразу перед выбранным">прошлым периодом</button>
        {#if data.days <= 7}<button type="button" class:is-active={data.cmp.key === 'week'} onclick={() => setCmp('week')} title="Те же дни неделю назад">неделей раньше</button>{/if}
        <label class="flex items-center gap-1 px-1.5 {data.cmp.key === 'custom' ? 'is-active' : ''}" title="Свой день начала: сравнится период той же длины, начиная с этого дня">
          <span class="text-[12px]">датой</span>
          <input type="date" class="input h-6 px-1 text-[12px]" max={period ? shiftDay(period.startDate, -1) : undefined} value={data.cmp.key === 'custom' ? data.cmp.start : customDate} onchange={(ev) => { customDate = ev.currentTarget.value; if (customDate) setCmp(customDate); }} />
        </label>
      </div>
      <button type="button" class="btn btn-sec btn-sm" onclick={downloadCsv} disabled={!rows.length} title="Таблица как на экране одним файлом CSV (открывается в Excel): период, с чем сравнили, итог и все сайты в том же порядке, избранные наверху; скрытые сайты не попадают; если в шапке выбрана группа или консоль — только её сайты">Скачать CSV</button>
    </div>
  </header>

  {#if data.errors.length > 0}
    <div class="app-errors">
      <div class="app-errors-title">Ошибки</div>
      <ul class="ml-4 list-disc">
        {#each data.errors as er}<li class="pii"><span class="font-medium">{er.accountEmail}</span>: {er.reason}</li>{/each}
      </ul>
    </div>
  {/if}

  {#if data.entries.length === 0}
    <div class="app-empty">
      <div class="app-empty-title">Сайтов нет</div>
      <p class="app-empty-sub">Подключите консоль Google на странице <a class="text-acc hover:underline" href="/">Accounts</a>.</p>
    </div>
  {:else}
    <div class="overflow-x-auto rounded border border-line bg-pane">
      <table class="app-table is-roomy">
        <thead>
          <tr>
            <th class="w-8" title="Избранное — наверху таблицы"><span class="sr-only">Избранное</span>★</th>
            <SortTh {sort} k="site" label="Сайт" />
            <SortTh {sort} k="clicks" label="Клики" num />
            <SortTh {sort} k="dClicks" label="± клики" num title="Изменение кликов к {cmpLabel || 'прошлому периоду'}: сколько и в процентах" />
            <SortTh {sort} k="eg" label="Из Google" num title="Входы на сайт из Google — по счётчику на сайте (как на «Кнопках»)" />
            <SortTh {sort} k="impr" label="Показы" num />
            <SortTh {sort} k="dImpr" label="± показы" num title="Изменение показов к {cmpLabel || 'прошлому периоду'}" />
            <SortTh {sort} k="ctr" label="CTR" num />
            <SortTh {sort} k="pos" label="Позиция" num title="Средняя позиция, взвешенная по показам" />
            <SortTh {sort} k="dPos" label="± позиция" num title="▲ — поднялся (место стало выше), ▼ — опустился; к {cmpLabel || 'прошлому периоду'}" />
            <SortTh {sort} k="eb" label="Bing" num title="Входы на сайт из Bing — по счётчику на сайте" />
            <SortTh {sort} k="es" label="Др. поиск" num title="Входы из других поисковиков: Яндекс, DuckDuckGo, Yahoo, Ecosia… — по счётчику на сайте" />
            <SortTh {sort} k="eai" label="ИИ" num title="Входы из ИИ-помощников: ChatGPT, Perplexity, Gemini, Copilot, Claude — по счётчику на сайте" />
            <SortTh {sort} k="eo" label="Др. сайты" num title="Входы с других сайтов, из соцсетей и по ссылкам с метками utm — по счётчику на сайте" />
            <SortTh {sort} k="ext" label="Всего не из Google" num title="Bing + другие поисковики + ИИ + другие сайты, без Google и без прямых заходов; рядом — изменение к {cmpLabel || 'прошлому периоду'}" />
            <SortTh {sort} k="ed" label="Прямые" num title="Прямые заходы по счётчику на сайте (как на «Кнопках»): набрали адрес, закладка, приложение, мессенджер — без адреса, откуда пришли. Свои визиты и роботы не считаются. Рядом — изменение к {cmpLabel || 'прошлому периоду'}" />
            <SortTh {sort} k="buy" label="Закупки ссылок" title="Последняя закупка ссылок на сайт из «Групп»: дата и сколько ссылок; нажмите — что изменилось после неё. «ещё N» — прошлые закупки" />
          </tr>
          <tr class="is-total">
            <td></td>
            <td>Итого · {visible.length} сайтов</td>
            <td class="num app-num pii">{fmt(totals.clicks)}</td>
            <td class="num app-num">{@render delta(totals.dClicks, totals.pClicks)}</td>
            <td class="num app-num pii">{fmt(totals.ext.g)}</td>
            <td class="num app-num pii">{fmt(totals.impr)}</td>
            <td class="num app-num">{@render delta(totals.dImpr, totals.pImpr)}</td>
            <td class="num app-num pii">{totals.ctr === null ? '—' : (totals.ctr * 100).toFixed(1) + '%'}</td>
            <td class="num app-num pii">{totals.pos === null ? '—' : totals.pos.toFixed(1)}</td>
            <td class="num app-num">{@render posDelta(totals.dPos)}</td>
            <td class="num app-num pii">{fmt(totals.ext.b)}</td>
            <td class="num app-num pii">{fmt(totals.ext.s)}</td>
            <td class="num app-num pii">{fmt(totals.ext.ai)}</td>
            <td class="num app-num pii">{fmt(totals.ext.o)}</td>
            <td class="num app-num pii"><span class="font-semibold">{fmt(totals.ext_)}</span> {@render delta(totals.dExt, totals.pExt)}</td>
            <td class="num app-num pii">{fmt(totals.ext.d)} {#if totals.dEd}{@render delta(totals.dEd, totals.pEd)}{/if}</td>
            <td></td>
          </tr>
        </thead>
        <tbody>
          {#each rows as e (keyOf(e))}
            {@render row(e, false)}
          {/each}
        </tbody>
      </table>
    </div>

    {#if hiddenRows.length}
      <details class="mt-4">
        <summary class="cursor-pointer text-xs text-ink-3">Скрытые сайты · {hiddenRows.length}</summary>
        <div class="mt-2 overflow-x-auto rounded border border-line bg-pane">
          <table class="app-table" data-nostick>
            <tbody>
              {#each hiddenRows as e (keyOf(e))}
                {@render row(e, true)}
              {/each}
            </tbody>
          </table>
        </div>
      </details>
    {/if}
  {/if}
</main>

<style>
  .fav {
    display: inline-flex;
    padding: 2px;
    border-radius: 4px;
    color: rgb(var(--ink-4));
  }
  .fav:hover {
    color: rgb(var(--ink-2));
    background: rgb(var(--sunk));
  }
  .fav.is-on {
    color: rgb(var(--warn));
  }
</style>
