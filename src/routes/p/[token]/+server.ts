import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db';
import { requireAdmin } from '$lib/server/guard';
import { linkOk, unlock } from '$lib/server/private-mode';

// Секретная ссылка скрытого режима (private-mode.ts): открыть его в этом
// браузере на час и перейти в «Найти сайт». Неверный секрет — 404.
export const GET: RequestHandler = ({ params, cookies, locals, url }) => {
  requireAdmin(locals);
  if (!linkOk(params.token)) throw error(404, 'Not found');
  unlock(db(), cookies, url.protocol === 'https:');
  throw redirect(303, '/find');
};
