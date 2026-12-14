/**
 * 轻量 CSV 解析器：与 toCsv 导出对称，支持 BOM、CRLF、双引号转义、引号内逗号/换行。
 * 不引入第三方依赖，避免 CI 构建的不确定性。
 */
export function parseCsv(text: string): string[][] {
  // 去掉开头的 BOM（导出时加了 \ufeff 方便 Excel 识别中文）
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          // 转义的双引号 ""
          field += '"';
          i++;
        } else {
          // 结束引号
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      // 忽略 CR，由 LF 收尾
      if (src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  // 收尾最后一个字段/行（文件末尾可能没有换行）
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // 丢弃完全空行
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ''));
}

/** 把 CSV 行按表头映射成对象，表头做 trim 兼容导出格式 */
export function csvRowsToObjects(rows: string[][]): Record<string, string>[] {
  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = (cells[idx] ?? '').trim();
    });
    return obj;
  });
}
