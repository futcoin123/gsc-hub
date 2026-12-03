import type { PageServerLoad } from './$types';
import { db } from '$lib/server/db';
import { requireAdmin } from '$lib/server/guard';
import { reportPeriod } from '$lib/server/report-period';
import { listAccounts, isUsableAccount } from '$lib/server/accounts';
import { listSitesForAccountAll, searchAnalyticsQuery } from '$lib/server/google';
import { checkoutSourcesForRange, clicksForRange, timeForRange, visitStatsForRange } from '$lib/server/button-clicks';
import { excludedHosts } from '$lib/server/excluded-hosts';
import { hostKey } from '$lib/utils/fold-query';
import { sourceOf } from '$lib/utils/traffic-source';

// «Найти сайт» (просьба владелицы 03.12.2026): вписать домен и увидеть его
// статистику — в том числе у сайта, убранного из общих списков
// (excluded-hosts.ts, mit-hund-urlaub.de). Google — по всем консолям, без
// фильтров шапки; счётчик — за тот же период, что «Кнопки» (с сегодняшним днём).

const cleanDomain = (raw: string) => raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^sc-domain:/, '').split(/[/?#\s]/)[0].replace(/^www\./, '').replace(/\.$/, '');

export const load: PageServerLoad = async ({ url, locals }) => {
  requireAdmin(locals);
  const q = url.searchParams.get('d') ?? '';
  const host = cleanDomain(q);
  const period = reportPeriod(db(), { includeToday: true });
  if (!host) return { q, host: '', period, found: null };
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return { q, host, period, found: null, bad: true };

  // ── Google: все property этого домена во всех консолях ──
  const accounts = listAccounts(db()).filter(isUsableAccount);
  const lists = await Promise.allSettled(accounts.map((a) => listSitesForAccountAll(db(), a)));
  const props: { siteUrl: string; accountId: string; account: string; permission: string; clicks: number | null; impressions: number | null; position: number | null; error: string | null }[] = [];
  const errors: string[] = [];
  await Promise.all(
    lists.map(async (r, i) => {
      const acc = accounts[i];
      if (r.status !== 'fulfilled') return void errors.push(`${acc.label || acc.email}: ${(r.reason as Error).message.slice(0, 120)}`);
      for (const s of r.value) {
        if (hostKey(s.siteUrl) !== host) continue;
        const row = { siteUrl: s.siteUrl, accountId: acc.id, account: acc.label || acc.email, permission: s.permissionLevel, clicks: null as number | null, impressions: null as number | null, position: null as number | null, error: null as string | null };
        if (s.permissionLevel !== 'siteUnverifiedUser') {
          try {
            const days = await searchAnalyticsQuery(db(), acc, s.siteUrl, { startDate: period.startDate, endDate: period.endDate, dimensions: ['date'] });
            let c = 0, imp = 0, pw = 0;
            for (const d of days) {
              c += d.clicks;
              imp += d.impressions;
              pw += d.position * d.impressions;
            }
            row.clicks = c;
            row.impressions = imp;
            row.position = imp ? pw / imp : null;
          } catch (e) {
            row.error = (e as Error).message.slice(0, 160);
          }
        }
        props.push(row);
      }
    })
  );
  // Подтверждённые и с показами — первыми.
  props.sort((a, b) => Number(b.permission !== 'siteUnverifiedUser') - Number(a.permission !== 'siteUnverifiedUser') || (b.impressions ?? -1) - (a.impressions ?? -1));

  // ── Счётчик на сайте ──
  const clicks = clicksForRange(db(), period.startDate, period.endDate).filter((r) => r.host === host);
  const time = timeForRange(db(), period.startDate, period.endDate).filter((r) => r.host === host);
  const visits = visitStatsForRange(db(), period.startDate, period.endDate).find((r) => r.host === host) ?? { visits: 0, bounces: 0 };
  const src = { google: 0, bing: 0, search: 0, ai: 0, direct: 0, other: 0 };
  const byPage = new Map<string, { page: string; views: number; seconds: number; buttons: number; checkouts: number }>();
  const pageRow = (p: string) => byPage.get(p) ?? (byPage.set(p, { page: p, views: 0, seconds: 0, buttons: 0, checkouts: 0 }), byPage.get(p)!);
  let views = 0, buttons = 0, checkouts = 0;
  const actions = new Map<string, { kind: string; label: string; target: string; page: string; n: number }>();
  for (const r of clicks) {
    if (r.kind === 'view') {
      views += r.n;
      pageRow(r.page).views += r.n;
      const s = sourceOf(r.target);
      if (s) {
        const k = s.key === 'Google' ? 'google' : s.key === 'Bing' ? 'bing' : s.group === 'search' ? 'search' : s.group === 'ai' ? 'ai' : s.group === 'direct' ? 'direct' : 'other';
        src[k] += r.n;
      }
      continue;
    }
    if (r.kind === 'submit') {
      checkouts += r.n;
      pageRow(r.page).checkouts += r.n;
    } else if (r.kind === 'button' || r.kind === 'out') {
      buttons += r.n;
      pageRow(r.page).buttons += r.n;
    }
    const k = `${r.kind}\n${r.label}\n${r.target}\n${r.page}`;
    const a = actions.get(k) ?? { kind: r.kind, label: r.label, target: r.target, page: r.page, n: 0 };
    a.n += r.n;
    actions.set(k, a);
  }
  let seconds = 0;
  for (const t of time) {
    seconds += t.seconds;
    pageRow(t.page).seconds += t.seconds;
  }
  const checkoutSources = checkoutSourcesForRange(db(), period.startDate, period.endDate).filter((r) => r.host === host).sort((a, b) => b.n - a.n);

  return {
    q,
    host,
    period,
    excluded: excludedHosts(db()).has(host),
    found: {
      props,
      errors,
      counter: {
        views, seconds, buttons, checkouts, src,
        visits: visits.visits,
        bounces: visits.bounces,
        pages: [...byPage.values()].sort((a, b) => b.views - a.views || b.checkouts - a.checkouts),
        actions: [...actions.values()].sort((a, b) => (a.kind === 'submit' ? 0 : 1) - (b.kind === 'submit' ? 0 : 1) || b.n - a.n).slice(0, 100),
        checkoutSources
      }
    }
  };
};
