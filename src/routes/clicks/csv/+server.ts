import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db';
import { requireAdmin } from '$lib/server/guard';
import { reportPeriod } from '$lib/server/report-period';
import { activeGroupHosts } from '$lib/server/site-groups';
import { excludedHosts } from '$lib/server/excluded-hosts';
import { counterCsv, counterRange } from '$lib/server/counter-api';

// «Скачать CSV» на странице «Кнопки»: единый счётчик за период из шапки (или
// ?start=&end=), все сайты счётчика или только группы, выбранной в шапке.
// Скрытые сайты в файл не попадают, как и на самой странице.
export const GET: RequestHandler = async ({ locals, url }) => {
  requireAdmin(locals);
  let range;
  if (url.searchParams.get('start') || url.searchParams.get('end')) {
    try {
      range = counterRange((k) => url.searchParams.get(k));
    } catch (e) {
      throw error(400, (e as Error).message);
    }
  } else {
    const p = reportPeriod(db(), { includeToday: true });
    range = { start: p.startDate, end: p.endDate };
  }
  const hidden = excludedHosts(db());
  const group = activeGroupHosts(db());
  const csv = counterCsv(db(), range, (h) => !hidden.has(h) && (!group || group.has(h)));
  const name = `counter_${range.start}_${range.end}.csv`;
  // BOM — чтобы Excel открыл кириллицу (подписи кнопок, источники) без кракозябр.
  return new Response('﻿' + csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'no-store'
    }
  });
};
