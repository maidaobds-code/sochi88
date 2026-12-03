// Bộ đọc tin nhắn thu chi, mỗi dòng một khoản. Từ khóa và đơn vị lấy từ cấu hình (trang Quản trị).
// Ví dụ với cấu hình mặc định:
//   Anh Nam thu 1,5tr tiền hàng
//   Hùng 3 thùng x 120k nước
//   Tanaka thu 5000 yên  |  Sato trả 1,2man  |  Kimura nhận ¥8,000
import { DEFAULT_CONFIG } from './shared/config.js';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isLatin = (w) => /^[\p{Script=Latin}\p{M}]+$/u.test(w);
// Từ chữ Latin cần ranh giới từ; chữ Nhật/Hán thì không (tiếng Nhật thường viết liền)
const boundedWord = (w) => (isLatin(w) ? `(?<![\\p{L}\\d])${escapeRe(w)}(?![\\p{L}\\d])` : escapeRe(w));

function toNumber(numStr, hasMultiplier) {
  const s = numStr.replace(/[.,]$/, '');
  const seps = s.match(/[.,]/g) || [];
  if (hasMultiplier && seps.length === 1 && /[.,]\d{1,2}$/.test(s)) return Number(s.replace(',', '.'));
  return Number(s.replace(/[.,]/g, ''));
}

const clean = (s) => s.replace(/\s+/g, ' ').replace(/^[\s:,\-–]+|[\s:,\-–]+$/g, '').trim();

export function createParser(config = DEFAULT_CONFIG) {
  const unitInfo = {};
  for (const [cur, list] of Object.entries(config.units)) for (const u of list) unitInfo[u.word.toLowerCase()] = [cur, u.mult];
  const unitWords = Object.keys(unitInfo).sort((a, b) => b.length - a.length).map(escapeRe);
  const UNIT_RE = unitWords.length ? unitWords.join('|') : '(?!)';
  const MONEY = `(¥\\s*)?(\\d[\\d.,]*)\\s*(${UNIT_RE})?(?![\\p{L}\\d])`;
  const MONEY_RE = new RegExp(MONEY, 'iu');
  const MONEY_FULL_RE = new RegExp(`^${MONEY}$`, 'iu');
  const sep = config.qtySeparators.map(escapeRe).join('|');
  const QTY_PRICE_RE = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*([\\p{L}]+(?:\\s+[\\p{L}]+)?\\s*)?(?:${sep})\\s*${MONEY}`, 'iu');

  const typeOf = {};
  for (const w of config.keywords.thu) typeOf[w.toLowerCase()] = 'thu';
  for (const w of config.keywords.chi) typeOf[w.toLowerCase()] = 'chi';
  const kwWords = Object.keys(typeOf).sort((a, b) => b.length - a.length);
  const KEYWORD_RE = new RegExp(kwWords.map((w) => `(${boundedWord(w)})`).join('|'), 'giu');

  function parseMoney(prefix, numStr, unit) {
    const u = unit ? unit.toLowerCase() : null;
    const [currency, mult] = u ? unitInfo[u] : prefix ? ['JPY', 1] : [null, 1];
    const n = toNumber(numStr, mult > 1);
    if (!Number.isFinite(n) || n <= 0) return null;
    return { amount: Math.round(n * mult), currency: prefix ? 'JPY' : currency };
  }

  // Lấy từ khóa thu/chi CUỐI CÙNG đứng trước số tiền ("Chị Thu chi 200k" -> chi)
  function findKeyword(line) {
    const firstNum = line.search(/[¥\d]/);
    const limit = firstNum === -1 ? line.length : firstNum;
    let found = null;
    for (const m of line.matchAll(KEYWORD_RE)) if (m.index < limit) found = m;
    return found;
  }

  function parseLine(raw) {
    const line = raw.trim();
    const result = { raw, name: '', type: config.defaultType || 'thu', amount: 0, currency: null, note: '', errors: [], warnings: [] };

    let before, rest;
    const kw = findKeyword(line);
    if (kw) {
      before = line.slice(0, kw.index);
      rest = line.slice(kw.index + kw[0].length);
      result.type = typeOf[kw[0].toLowerCase()];
    } else {
      const firstNum = line.search(/[¥\d]/);
      before = firstNum === -1 ? line : line.slice(0, firstNum);
      rest = firstNum === -1 ? '' : line.slice(firstNum);
      if (config.defaultType) result.warnings.push(`Không ghi thu/chi, mặc định là ${config.defaultType}`);
      else result.errors.push('Thiếu từ khóa thu/chi');
    }
    result.name = clean(before);

    let qtyNote = '';
    let match = rest.match(QTY_PRICE_RE);
    if (match) {
      const qty = toNumber(match[1], true);
      const price = parseMoney(match[3], match[4], match[5]);
      if (price && qty > 0) {
        result.amount = Math.round(qty * price.amount);
        result.currency = price.currency;
        const item = clean(match[2] || '');
        const priceText = `${match[3] ? '¥' : ''}${match[4]}${match[5] || ''}`;
        qtyNote = `${match[1]}${item ? ' ' + item : ''} x ${priceText}`;
      } else match = null;
    }
    if (!match) {
      match = rest.match(MONEY_RE);
      if (match) {
        const m = parseMoney(match[1], match[2], match[3]);
        if (m) { result.amount = m.amount; result.currency = m.currency; } else match = null;
      }
    }
    result.note = clean([qtyNote, match ? rest.replace(match[0], ' ') : rest].filter(Boolean).join(' '));

    if (!result.name) result.errors.push('Thiếu tên khách hàng');
    if (!result.amount) result.errors.push('Không đọc được số tiền');
    return result;
  }

  return {
    parseLine,
    // Đọc một ô số tiền: "1,5tr", "200k", "5000 yên", "¥8,000" -> { amount, currency|null }
    parseAmountText(text) {
      const m = String(text || '').trim().match(MONEY_FULL_RE);
      return m ? parseMoney(m[1], m[2], m[3]) : null;
    },
    parseMessages(text) {
      return text.split(/\r?\n/)
        .map((raw, i) => ({ lineNo: i + 1, raw }))
        .filter(({ raw }) => raw.trim() && !raw.trim().startsWith('#'))
        .map(({ lineNo, raw }) => ({ lineNo, ...parseLine(raw) }));
    },
  };
}
