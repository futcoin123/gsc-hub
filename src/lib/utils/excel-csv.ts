// Файлы CSV для Excel с русской локалью: «;» между колонками, запятая в дробях,
// BOM — чтобы кириллица открылась без мастера импорта. Текст, начинающийся с
// = + - @, Excel принял бы за формулу — такой текст (но не число) экранируем.

export function excelCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@]/.test(s) && !/^[+-]?\d/.test(s) ? `'${s}` : s;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Дробь с запятой: 12.345 → «12,3»; null → пусто. */
export const excelDec = (n: number | null | undefined, digits = 1) => (n === null || n === undefined || !Number.isFinite(n) ? '' : n.toFixed(digits).replace('.', ','));

/** Строки → текст файла: заголовок отчёта (если есть), пустая строка, таблица. */
export function excelCsv(rows: unknown[][], title?: string): string {
  const lines = rows.map((r) => r.map(excelCell).join(';'));
  return [...(title ? [excelCell(title), ''] : []), ...lines].join('\r\n') + '\r\n';
}

/** Отдать файл браузеру. */
export function downloadCsv(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
