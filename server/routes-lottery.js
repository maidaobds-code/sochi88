const SOURCE = 'https://www.kqxs.vn';

const cache = new Map();

function text(html = '') {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTable(tableHtml, index) {
  const title = text(tableHtml.match(/<caption[\s\S]*?<\/caption>/i)?.[0] || '');
  const region = /Miền Bắc/i.test(title) ? 'Miền Bắc' : /Miền Nam/i.test(title) ? 'Miền Nam' : 'Miền Trung';
  const rows = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
  let stations = [];
  const prizes = [];

  rows.forEach((row, rowIndex) => {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (cells.length < 2) return;
    const label = text(cells[0]);
    if (rowIndex === 0 && /Giải|Mã ĐB/i.test(label)) {
      stations = [...cells[1].matchAll(/<span[^>]*class=["'][^"']*wrap-text[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi)].map((m) => text(m[1]));
      if (!stations.length && region === 'Miền Bắc') stations = ['Miền Bắc'];
      return;
    }
    const numbers = [...cells[1].matchAll(/data-value=["'](\d+)["']/gi)].map((m) => m[1]);
    if (!numbers.length) {
      const plain = text(cells[1]);
      numbers.push(...(plain.match(/\b\d{2,6}\b/g) || []));
    }
    if (!numbers.length || /Mã ĐB/i.test(label)) return;
    prizes.push({
      name: label,
      numbers: numbers.map((value, i) => ({ value, station: stations[i % Math.max(stations.length, 1)] || region })),
    });
  });

  return { id: index, region, title, stations, prizes };
}

export function parseResults(html) {
  const tables = [...html.matchAll(/<table[^>]*id=["']result_(\d+)["'][^>]*>[\s\S]*?<\/table>/gi)]
    .map((m) => parseTable(m[0], Number(m[1])))
    .filter((table) => table.prizes.length);
  return tables;
}

function titleDate(tables, fallback) {
  const match = tables[0]?.title?.match(/(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
  return match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : fallback;
}

function previousDate(date) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

async function fetchDate(date) {
  const [year, month, day] = date.split('-');
  const sourceUrl = `${SOURCE}/ngay-${day}-${month}-${year}`;
  const response = await fetch(sourceUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SoThuChi/1.0; +local-app)' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const tables = parseResults(await response.text());
  return { sourceUrl, tables, actualDate: titleDate(tables, date) };
}

export function registerLotteryRoutes(app, { auth, wrap, HttpError, isDate }) {
  app.get('/api/lottery', auth, wrap(async (req, res) => {
    const date = String(req.query.date || '');
    const allowFallback = String(req.query.fallback || '') === '1';
    if (!isDate(date)) throw new HttpError(400, 'Ngày tra cứu không hợp lệ.');
    const cacheKey = `${date}:${allowFallback ? 'fallback' : 'strict'}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.savedAt < 20_000) return res.json(cached.data);

    let result;
    try {
      result = await fetchDate(date);
      if ((!result.tables.length || result.actualDate !== date) && allowFallback) result = await fetchDate(previousDate(date));
    } catch {
      throw new HttpError(502, 'Không kết nối được trang kết quả. Vui lòng thử lại.');
    }
    if (!result.tables.length || (!allowFallback && result.actualDate !== date)) {
      throw new HttpError(404, 'Chưa có kết quả đúng ngày đã chọn. Hệ thống không dùng kết quả ngày khác để đối chứng.');
    }
    const actualDate = result.actualDate || date;
    const data = {
      date: actualDate,
      requestedDate: date,
      isFallback: actualDate !== date,
      sourceUrl: result.sourceUrl,
      fetchedAt: new Date().toISOString(),
      tables: result.tables,
    };
    cache.set(cacheKey, { savedAt: Date.now(), data });
    res.json(data);
  }));
}
