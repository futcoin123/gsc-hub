import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db';
import { requireApiToken } from '$lib/server/api-token';
import { CounterError, counterAnswer } from '$lib/server/counter-api';

// Единый счётчик сайтов по ключу API: без `site` — итоги по всем сайтам ключа,
// с `site` — один сайт по страницам, действиям, источникам и дням.
export const GET: RequestHandler = async ({ request, url }) => {
  const caller = requireApiToken(request);
  try {
    return json(counterAnswer(db(), caller, (k) => url.searchParams.get(k)));
  } catch (e) {
    if (e instanceof CounterError) throw error(e.status, e.message);
    throw e;
  }
};
