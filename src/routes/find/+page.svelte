<script lang="ts">
  // «Найти сайт»: статистика одного сайта по домену — Google по всем консолям и
  // счётчик на сайте. Скрытый сайт (его нет в общих разделах) здесь виден по домену.
  import PeriodNote from '$lib/components/PeriodNote.svelte';
  import { enhance } from '$app/forms';
  import SortTh from '$lib/components/SortTh.svelte';
  import { TableSort } from '$lib/table-sort.svelte';

  let { data, form } = $props();
  const hhmm = (ts: number) => new Date(ts).toLocaleTimeString('ru-RU', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
  let googleForm = $state<HTMLFormElement | null>(null);
  let q = $state('');
  $effect.pre(() => {
    q = data.q;
  });

  const nf = new Intl.NumberFormat('ru-RU');
  const fmt = (n: number) => nf.format(Math.round(n));
  const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(1).replace('.', ',') + '%' : '—');
  const dur = (s: number) => (s < 60 ? `${Math.round(s)} с` : `${Math.floor(s / 60)} мин ${Math.round(s % 60)} с`);
  const KIND: Record<string, string> = { submit: 'Перешли к оплате', button: 'Кнопка', out: 'На другой сайт', link: 'Ссылка' };
  const SRC: [keyof NonNullable<typeof data.found>['counter']['src'], string][] = [
    ['google', 'Из Google'],
    ['bing', 'Из Bing'],
    ['search', 'Др. поиск'],
    ['ai', 'Из ИИ'],
    ['direct', 'Прямые'],
    ['other', 'Прочее']
  ];
  const siteHref = (p: { siteUrl: string; accountId: string }) => `/properties/${encodeURIComponent(p.siteUrl)}?acc=${encodeURIComponent(p.accountId)}`;

  // Сортировка таблиц по клику на заголовок (просьба владелицы 03.12.2026).
  type Page = NonNullable<typeof data.found>['counter']['pages'][number];
  type Action = NonNullable<typeof data.found>['counter']['actions'][number];
  type PK = 'page' | 'views' | 'avg' | 'buttons' | 'checkouts';
  type AK = 'kind' | 'label' | 'target' | 'page' | 'n';
  const pageSort = new TableSort<PK>('views', -1, ['views', 'avg', 'buttons', 'checkouts']);
  const actionSort = new TableSort<AK>(null, 1, ['n']);
  const pages = $derived(pageSort.apply(data.found?.counter.pages ?? [], (p: Page, k) => (k === 'avg' ? (p.views && p.seconds ? p.seconds / p.views : null) : p[k])));
  const actions = $derived(actionSort.apply(data.found?.counter.actions ?? [], (a: Action, k) => (k === 'kind' ? (KIND[a.kind] ?? a.kind) : a[k])));
</script>

<svelte:head><title>Найти сайт · GSC Hub</title></svelte:head>

<div class="desk">
  <section class="pane">
    <div class="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2">
      <h1 class="text-base font-semibold">Найти сайт</h1>
      <PeriodNote start={data.period.startDate} end={data.period.endDate} />
      <span class="text-xs text-ink-3">Статистика одного сайта по домену: Google по всем консолям и счётчик на сайте.</span>
    </div>
    {#if data.priv}
      {@const pv = data.priv}
      <div class="space-y-2 border-b border-line bg-sunk px-3 py-2 text-xs text-ink-2">
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-semibold text-ink">Скрытый режим открыт до {hhmm(pv.until)}</span>
          <span class="text-ink-3">— в этом браузере видны скрытые сайты и консоли.</span>
          <form method="POST" action="?/lock" use:enhance><button class="btn btn-sec btn-sm">Закрыть</button></form>
        </div>
        {#if form?.privError}<p class="text-bad">{form.privError}</p>{/if}
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-semibold">Скрытые сайты:</span>
          {#each pv.excluded as e (e.host)}
            <span class="inline-flex items-center gap-1 rounded border border-line bg-pane px-1.5 py-0.5">
              <a class="pii hover:text-acc hover:underline" href="/find?d={encodeURIComponent(e.host)}">{e.host}</a>
              <form method="POST" action="?/show" use:enhance={({ cancel }) => { if (!confirm(`Вернуть ${e.host} во все разделы? Его снова увидит каждый, кто входит в панель.`)) cancel(); }}>
                <input type="hidden" name="host" value={e.host} />
                <button class="text-ink-3 hover:text-acc" title="Вернуть во все разделы">вернуть</button>
              </form>
            </span>
          {:else}<span class="text-ink-3">нет</span>{/each}
          <form method="POST" action="?/hide" use:enhance class="flex items-center gap-1">
            <input class="input h-7 w-52 text-xs" name="host" aria-label="Скрыть сайт" autocomplete="off" />
            <button class="btn btn-sec btn-sm">Скрыть сайт</button>
          </form>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-semibold">Скрытые консоли:</span>
          {#each pv.accounts as a (a.id)}
            <span class="inline-flex items-center gap-1 rounded border border-line bg-pane px-1.5 py-0.5">
              <span class="pii">{a.label || a.email}</span>{#if a.status === 'revoked'}<span class="text-bad">доступ снят</span>{/if}
              <form method="POST" action="?/makePublic" use:enhance={({ cancel }) => { if (!confirm(`Сделать консоль ${a.label || a.email} обычной? Её и её сайты увидит каждый, кто входит в панель.`)) cancel(); }}>
                <input type="hidden" name="id" value={a.id} />
                <button class="text-ink-3 hover:text-acc" title="Сделать обычной: в списке консолей и в отчётах">сделать обычной</button>
              </form>
            </span>
          {:else}<span class="text-ink-3">нет</span>{/each}
          <form method="POST" action="?/connect" use:enhance={() => async ({ result, update }) => { if (result.type === 'success') googleForm?.submit(); else await update(); }}>
            <button class="btn btn-pri btn-sm" title="Войти в Google той почтой, где сайт: консоль подключится сразу скрытой">Подключить скрытую консоль</button>
          </form>
          <form bind:this={googleForm} method="POST" action="/?/connect" class="hidden"><input type="hidden" name="providerId" value="google" /></form>
        </div>
      </div>
    {/if}
    <form method="GET" class="flex flex-wrap items-center gap-2 px-3 py-3">
      <input class="input h-8 w-80 text-sm" name="d" bind:value={q}  aria-label="Домен сайта" autocomplete="off" />
      <button class="btn btn-pri btn-sm">Показать</button>
    </form>

    {#if data.bad}
      <p class="px-3 pb-3 text-sm text-bad">Не похоже на домен: «{data.q}».</p>
    {:else if data.found}
      {@const f = data.found}
      {@const c = f.counter}
      <div class="space-y-4 px-3 pb-4">
        <div class="flex flex-wrap items-center gap-2">
          <a class="pii text-lg font-semibold text-ink hover:text-acc hover:underline" href="https://{data.host}/" target="_blank" rel="noopener noreferrer">{data.host}</a>
          {#if data.hidden}<span class="badge badge-muted" title="Сайта нет в общих разделах хаба — его данные видны только здесь, по домену">скрыт из общих разделов</span>{/if}
        </div>

        <div>
          <h2 class="mb-1 text-sm font-semibold text-ink-2">Google Search Console</h2>
          {#if f.errors.length}<p class="mb-1 text-xs text-warn">Не ответили консоли: {f.errors.join('; ')}</p>{/if}
          {#if !f.props.length}
            <p class="text-xs text-ink-3">Сайта нет ни в одной подключённой консоли.</p>
          {:else}
            <table class="app-table max-w-4xl rounded border border-line bg-pane" data-nostick>
              <thead><tr><th>Property</th><th>Консоль</th><th class="num">Клики</th><th class="num">Показы</th><th class="num">CTR</th><th class="num">Позиция</th><th></th></tr></thead>
              <tbody>
                {#each f.props as p (p.accountId + p.siteUrl)}
                  <tr>
                    <td class="pii">{p.siteUrl}{#if p.permission === 'siteUnverifiedUser'} <span class="badge badge-muted">не подтверждён</span>{/if}</td>
                    <td class="pii text-xs text-ink-3">{p.account}</td>
                    {#if p.error}
                      <td colspan="4" class="text-xs text-bad">{p.error}</td>
                    {:else}
                      <td class="num app-num">{p.clicks === null ? '—' : fmt(p.clicks)}</td>
                      <td class="num app-num">{p.impressions === null ? '—' : fmt(p.impressions)}</td>
                      <td class="num app-num">{p.clicks === null || !p.impressions ? '—' : pct(p.clicks, p.impressions)}</td>
                      <td class="num app-num">{p.position === null ? '—' : p.position.toFixed(1).replace('.', ',')}</td>
                    {/if}
                    <td class="text-right">{#if p.permission !== 'siteUnverifiedUser'}<a class="btn btn-sec btn-sm" href={siteHref(p)}>Вся статистика →</a>{/if}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
            <p class="mt-1 text-[11px] text-ink-3">«Вся статистика» — страница сайта: графики, ключи, страницы, индексация.</p>
          {/if}
        </div>

        <div>
          <h2 class="mb-1 text-sm font-semibold text-ink-2">Счётчик на сайте</h2>
          {#if !c.views && !c.checkouts && !c.buttons}
            <p class="text-xs text-ink-3">За этот период счётчик от сайта ничего не присылал.</p>
          {:else}
            <div class="mb-3 grid max-w-5xl grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line sm:grid-cols-4 lg:grid-cols-6">
              {#each [['Просмотры страниц', fmt(c.views)], ...SRC.map(([k, label]) => [label, fmt(c.src[k])]), ['Среднее время', c.views ? dur(c.seconds / c.views) : '—'], ['Отказы', pct(c.bounces, c.visits)], ['Другие кнопки', fmt(c.buttons)], ['Перешли к оплате', fmt(c.checkouts)]] as [label, value] (label)}
                <div class="bg-pane px-3 py-2">
                  <div class="text-[11px] text-ink-3">{label}</div>
                  <div class="app-num text-base font-semibold text-ink">{value}</div>
                </div>
              {/each}
            </div>

            {#if c.pages.length}
              <h3 class="mb-1 text-xs font-semibold text-ink-2">По страницам</h3>
              <table class="app-table mb-3 max-w-4xl rounded border border-line bg-pane" data-nostick>
                <thead><tr><SortTh sort={pageSort} k="page" label="Страница" /><SortTh sort={pageSort} k="views" label="Просмотры" num /><SortTh sort={pageSort} k="avg" label="Среднее время" num /><SortTh sort={pageSort} k="buttons" label="Кнопки" num /><SortTh sort={pageSort} k="checkouts" label="Перешли к оплате" num /></tr></thead>
                <tbody>
                  {#each pages.slice(0, 50) as p (p.page)}
                    <tr>
                      <td class="pii max-w-[28rem] break-all"><a class="hover:text-acc hover:underline" href="https://{data.host}{p.page}" target="_blank" rel="noopener noreferrer">{p.page}</a></td>
                      <td class="num app-num">{fmt(p.views)}</td>
                      <td class="num app-num">{p.views && p.seconds ? dur(p.seconds / p.views) : '—'}</td>
                      <td class="num app-num {p.buttons ? '' : 'text-ink-4'}">{fmt(p.buttons)}</td>
                      <td class="num app-num {p.checkouts ? 'font-semibold' : 'text-ink-4'}">{fmt(p.checkouts)}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            {/if}

            {#if c.actions.length}
              <h3 class="mb-1 text-xs font-semibold text-ink-2">Что нажимали</h3>
              <table class="app-table mb-3 max-w-5xl rounded border border-line bg-pane" data-nostick>
                <thead><tr><SortTh sort={actionSort} k="kind" label="Что" /><SortTh sort={actionSort} k="label" label="Текст" /><SortTh sort={actionSort} k="target" label="Куда" /><SortTh sort={actionSort} k="page" label="На странице" /><SortTh sort={actionSort} k="n" label="Раз" num /></tr></thead>
                <tbody>
                  {#each actions as a (a.kind + a.label + a.target + a.page)}
                    <tr>
                      <td class="whitespace-nowrap text-xs {a.kind === 'submit' ? 'font-semibold text-up' : 'text-ink-3'}">{KIND[a.kind] ?? a.kind}</td>
                      <td class="pii text-xs">{a.label}</td>
                      <td class="pii max-w-[18rem] break-all text-xs text-ink-3">{a.target || '—'}</td>
                      <td class="pii max-w-[16rem] break-all text-xs text-ink-3">{a.page}</td>
                      <td class="num app-num">{fmt(a.n)}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            {/if}

            {#if f.counter.checkoutSources.length}
              <p class="text-xs text-ink-2">Откуда пришли те, кто перешёл к оплате: {f.counter.checkoutSources.map((s) => `${s.source === '(unknown)' ? 'неизвестно' : s.source === '(direct)' ? 'прямой заход' : s.source} — ${s.n}`).join(', ')}.</p>
            {/if}
          {/if}
        </div>
      </div>
    {/if}
  </section>
</div>
