import { building } from '$app/environment';
import { startBacklinkMonitor } from '$lib/server/backlink-monitor';
import { startUptimeMonitor } from '$lib/server/uptime';
import { startIndexMonitor } from '$lib/server/index-monitor';
import { db } from '$lib/server/db';
import { sequence } from '@sveltejs/kit/hooks';
import { handle as authHandle } from './auth';
import { authGuard } from '$lib/server/guard';
import { attachGscCacheStore } from '$lib/server/gsc-cache';
import { syncConsoles } from '$lib/server/console-import';

export const handle = sequence(authGuard, authHandle);

export const init = () => {
  if (!building) {
    // Ответы Google, сохранённые до перезапуска: страницы не ждут Google заново.
    try {
      attachGscCacheStore(db());
    } catch (e) {
      console.error('gsc cache store:', (e as Error).message);
    }
    // Консоли из репозитория консолей (зашифрованы для этого сервера).
    try {
      const n = syncConsoles(db());
      if (n) console.log(`consoles: добавлено или обновлено ${n}`);
    } catch (e) {
      console.error('consoles:', (e as Error).message);
    }
    startBacklinkMonitor();
    startUptimeMonitor(db);
    // Индексация сайтов раз в 3 дня — сама, по таймеру.
    startIndexMonitor(db);
  }
};
