// Cấu hình dùng chung cho frontend và backend:
// - từ khóa thu/chi (nhiều ngôn ngữ)
// - đơn vị tiền (chỉ cho phép hệ số là lũy thừa của 10)
// - công thức: % điều chỉnh khi thu / chi, làm tròn

export const CURRENCIES = ['VND', 'JPY'];
export const ALLOWED_MULTIPLIERS = [1, 10, 100, 1_000, 10_000, 100_000, 1_000_000, 1_000_000_000];

export const KEYWORD_PRESETS = {
  vi: { label: 'Tiếng Việt', thu: ['thu', 'nhận', 'nhan'], chi: ['chi', 'trả', 'tra'] },
  ja: { label: '日本語', thu: ['入金', '受取', '収入'], chi: ['出金', '支払', '支出'] },
  en: { label: 'English', thu: ['in', 'receive', 'received', 'income'], chi: ['out', 'pay', 'paid', 'expense'] },
};

export const DEFAULT_CONFIG = {
  keywords: {
    thu: [...KEYWORD_PRESETS.vi.thu],
    chi: [...KEYWORD_PRESETS.vi.chi],
  },
  defaultType: 'thu', // 'thu' | 'chi' | '' (bắt buộc ghi thu/chi)
  units: {
    VND: [
      { word: 'triệu', mult: 1_000_000 }, { word: 'tr', mult: 1_000_000 },
      { word: 'nghìn', mult: 1_000 }, { word: 'ngàn', mult: 1_000 }, { word: 'k', mult: 1_000 },
      { word: 'vnđ', mult: 1 }, { word: 'vnd', mult: 1 }, { word: 'đ', mult: 1 },
    ],
    // man/m = 1 vạn yên (10.000), sen/s = 1 nghìn yên (1.000)
    JPY: [
      { word: 'man', mult: 10_000 }, { word: 'm', mult: 10_000 }, { word: '万', mult: 10_000 },
      { word: 'sen', mult: 1_000 }, { word: 's', mult: 1_000 }, { word: '千', mult: 1_000 },
      { word: 'yên', mult: 1 }, { word: 'yen', mult: 1 }, { word: 'jpy', mult: 1 }, { word: '円', mult: 1 },
    ],
  },
  qtySeparators: ['x', '×', '*'],
  jpyRate: 0, // tỷ giá: 1 ¥ = jpyRate đ (0 = chưa cài). Dùng để nhân giá / tiền trả khác loại tiền và quy đổi tổng.
  formula: {
    thuPercent: 0,   // vd: -5 = chiết khấu 5% khi thu
    chiPercent: 0,   // vd: 2 = cộng phí 2% khi chi
    rounding: { VND: 1, JPY: 1 }, // làm tròn đến bội số này
  },
  lottery: {
    pointAliases: ['d', 'điểm', 'diem'],
    types: [
      { key: 'de', label: 'Đề', aliases: ['de', 'đề'], mode: 'special', count: 1, calculation: 'multiplier', pointPrice: { VND: 0.85, JPY: 0.85 }, pointPayout: { VND: 80, JPY: 80 }, fee: 0.85, rate: 80 },
      { key: 'nhat', label: 'Nhất', aliases: ['nhat', 'nhất', 'n'], mode: 'first', count: 1, calculation: 'multiplier', pointPrice: { VND: 1, JPY: 1 }, pointPayout: { VND: 70, JPY: 70 }, fee: 1, rate: 70 },
      { key: 'lo', label: 'Lô', aliases: ['lo', 'lô', 'l'], mode: 'all', count: 1, calculation: 'points', pointPrice: { VND: 21_800, JPY: 21_800 }, pointPayout: { VND: 80_000, JPY: 80_000 }, fee: 21.8, rate: 80 },
      { key: 'xien2', label: 'Lô xiên 2', aliases: ['x2', 'xi2', 'xien2'], mode: 'combo', count: 2, pointPrice: { VND: 0.65, JPY: 0.65 }, pointPayout: { VND: 10, JPY: 10 }, fee: 0.65, rate: 10 },
      { key: 'xien3', label: 'Lô xiên 3', aliases: ['x3', 'xi3', 'xien3'], mode: 'combo', count: 3, pointPrice: { VND: 1, JPY: 1 }, pointPayout: { VND: 40, JPY: 40 }, fee: 1, rate: 40 },
      { key: 'xien4', label: 'Lô xiên 4', aliases: ['x4', 'xi4', 'xien4'], mode: 'combo', count: 4, pointPrice: { VND: 1, JPY: 1 }, pointPayout: { VND: 100, JPY: 100 }, fee: 1, rate: 100 },
    ],
  },
};

const clone = (o) => JSON.parse(JSON.stringify(o));

// Kiểm tra & chuẩn hóa cấu hình. Ném Error với thông báo tiếng Việt nếu sai.
export function validateConfig(input) {
  const c = clone({ ...DEFAULT_CONFIG, ...input });
  const seen = new Map();
  const word = (w, where) => {
    const s = String(w || '').trim().toLowerCase();
    if (!s) return null;
    if (s.length > 15) throw new Error(`"${s}" quá dài (tối đa 15 ký tự).`);
    if (/[\d\s.,]/.test(s)) throw new Error(`"${s}" không được chứa số, dấu cách, dấu chấm hoặc phẩy.`);
    if (seen.has(s)) throw new Error(`"${s}" bị trùng (${seen.get(s)} và ${where}).`);
    seen.set(s, where);
    return s;
  };
  const list = (arr, where, max = 20) => {
    if (!Array.isArray(arr)) throw new Error(`Danh sách ${where} không hợp lệ.`);
    if (arr.length > max) throw new Error(`${where}: tối đa ${max} mục.`);
    return arr.map((w) => word(w, where)).filter(Boolean);
  };

  c.keywords = { thu: list(c.keywords?.thu, 'từ khóa thu'), chi: list(c.keywords?.chi, 'từ khóa chi') };
  if (!c.keywords.thu.length || !c.keywords.chi.length) throw new Error('Cần ít nhất 1 từ khóa thu và 1 từ khóa chi.');
  if (!['thu', 'chi', ''].includes(c.defaultType)) throw new Error('Kiểu mặc định không hợp lệ.');

  const units = {};
  for (const cur of CURRENCIES) {
    const arr = c.units?.[cur];
    if (!Array.isArray(arr) || arr.length > 20) throw new Error(`Đơn vị ${cur} không hợp lệ.`);
    units[cur] = arr.map((u) => {
      const mult = Number(u.mult);
      if (!ALLOWED_MULTIPLIERS.includes(mult)) throw new Error(`Hệ số của "${u.word}" phải là 1, 10, 100, 1.000, 10.000, ...`);
      if (cur === 'VND' && String(u.word || '').trim().toLowerCase() === 'd') return null;
      const w = word(u.word, `đơn vị ${cur}`);
      return w ? { word: w, mult } : null;
    }).filter(Boolean);
  }
  c.units = units;

  c.qtySeparators = (Array.isArray(c.qtySeparators) ? c.qtySeparators : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean).slice(0, 5);
  for (const s of c.qtySeparators) {
    if (s.length > 3 || /[\d\s]/.test(s)) throw new Error(`Dấu nhân "${s}" không hợp lệ.`);
  }
  if (!c.qtySeparators.length) c.qtySeparators = ['x'];

  const pct = (v, label) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= -100 || n > 100) throw new Error(`${label} phải trong khoảng -99 đến 100 (%).`);
    return Math.round(n * 100) / 100;
  };
  const rounding = {};
  for (const cur of CURRENCIES) {
    const r = Number(c.formula?.rounding?.[cur] ?? 1);
    if (!ALLOWED_MULTIPLIERS.includes(r) || r > 100_000) throw new Error(`Làm tròn ${cur} phải là 1, 10, 100, 1.000, 10.000 hoặc 100.000.`);
    rounding[cur] = r;
  }
  const rate = Number(c.jpyRate ?? 0);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100_000) throw new Error('Tỷ giá phải là số từ 0 đến 100.000 (1 ¥ = ? đ).');
  c.jpyRate = Math.round(rate * 10_000) / 10_000;

  c.formula = {
    thuPercent: pct(c.formula?.thuPercent ?? 0, '% khi thu'),
    chiPercent: pct(c.formula?.chiPercent ?? 0, '% khi chi'),
    rounding,
  };
  let lotteryTypes = Array.isArray(c.lottery?.types) ? c.lottery.types : DEFAULT_CONFIG.lottery.types;
  if (!lotteryTypes.some((type) => type.key === 'nhat')) {
    const usedAliases = new Set(lotteryTypes.flatMap((type) => Array.isArray(type.aliases) ? type.aliases.map((alias) => String(alias).toLowerCase()) : []));
    const nhat = clone(DEFAULT_CONFIG.lottery.types.find((type) => type.key === 'nhat'));
    nhat.aliases = nhat.aliases.filter((alias) => !usedAliases.has(alias));
    if (!nhat.aliases.length) nhat.aliases = ['g1'];
    const deIndex = lotteryTypes.findIndex((type) => type.key === 'de');
    lotteryTypes = [...lotteryTypes];
    lotteryTypes.splice(deIndex >= 0 ? deIndex + 1 : 0, 0, nhat);
  }
  if (!lotteryTypes.length || lotteryTypes.length > 20) throw new Error('Cần từ 1 đến 20 công thức xổ số.');
  const lotteryKeys = new Set();
  const lotteryAliases = new Set();
  const pointAliases = [...new Set((Array.isArray(c.lottery?.pointAliases) ? c.lottery.pointAliases : DEFAULT_CONFIG.lottery.pointAliases).map((item) => String(item || '').trim().toLowerCase()).filter(Boolean))];
  if (!pointAliases.length || pointAliases.length > 20) throw new Error('Cần từ 1 đến 20 viết tắt của điểm Lô.');
  for (const alias of pointAliases) {
    if (alias.length > 15 || /[\d\s.,]/.test(alias)) throw new Error(`Viết tắt điểm Lô "${alias}" không hợp lệ.`);
  }
  c.lottery = { pointAliases, types: lotteryTypes.map((item, index) => {
    const key = String(item.key || '').trim().toLowerCase();
    const label = String(item.label || '').trim();
    const mode = ['special', 'first', 'all', 'combo'].includes(item.mode) ? item.mode : 'all';
    const count = mode === 'combo' ? Number(item.count) : 1;
    const rateValue = Number(item.rate);
    const defaultType = DEFAULT_CONFIG.lottery.types.find((type) => type.key === key);
    const calculation = ['multiplier', 'points'].includes(item.calculation) ? item.calculation : (defaultType?.calculation || 'multiplier');
    const pointPrice = {};
    const pointPayout = {};
    for (const currency of CURRENCIES) {
      const price = Number(item.pointPrice?.[currency] ?? defaultType?.pointPrice?.[currency] ?? item.fee ?? defaultType?.fee ?? 1);
      if (!Number.isFinite(price) || price < 0 || price > 1_000_000_000) throw new Error(`Đơn giá điểm ${currency} của "${label}" không hợp lệ.`);
      pointPrice[currency] = Math.round(price * 100) / 100;
      const paidPerPoint = Number(item.pointPayout?.[currency] ?? defaultType?.pointPayout?.[currency] ?? rateValue);
      if (!Number.isFinite(paidPerPoint) || paidPerPoint < 0 || paidPerPoint > 1_000_000_000) throw new Error(`Tiền trả mỗi điểm ${currency} của "${label}" không hợp lệ.`);
      pointPayout[currency] = Math.round(paidPerPoint * 100) / 100;
    }
    const feeValue = Number(item.fee ?? defaultType?.fee ?? 1);
    if (!/^[a-z][a-z0-9_-]{0,19}$/.test(key) || lotteryKeys.has(key)) throw new Error(`Mã công thức xổ số dòng ${index + 1} không hợp lệ hoặc bị trùng.`);
    if (!label || label.length > 40) throw new Error(`Tên công thức xổ số dòng ${index + 1} không hợp lệ.`);
    if (!Number.isInteger(count) || count < 1 || count > 10) throw new Error(`Số lượng số của "${label}" phải từ 1 đến 10.`);
    if (!Number.isFinite(rateValue) || rateValue < 0 || rateValue > 1_000_000) throw new Error(`Tỉ lệ của "${label}" không hợp lệ.`);
    if (!Number.isFinite(feeValue) || feeValue < 0 || feeValue > 1_000_000) throw new Error(`Phế/hệ số thu của "${label}" không hợp lệ.`);
    const aliases = [...new Set((Array.isArray(item.aliases) ? item.aliases : []).map((a) => String(a).trim().toLowerCase()).filter((alias) => alias && alias !== 'd'))];
    if (!aliases.length || aliases.length > 20) throw new Error(`"${label}" cần ít nhất một viết tắt.`);
    for (const alias of aliases) {
      if (alias.length > 15 || /\s/.test(alias) || lotteryAliases.has(alias)) throw new Error(`Viết tắt "${alias}" không hợp lệ hoặc bị trùng.`);
      lotteryAliases.add(alias);
    }
    lotteryKeys.add(key);
    return { key, label, aliases, mode, count, calculation, pointPrice, pointPayout, fee: Math.round(feeValue * 10_000) / 10_000, rate: Math.round(rateValue * 100) / 100 };
  }) };
  return c;
}

export function validatePercent(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= -100 || n > 100) throw new Error('Tỷ lệ phải trong khoảng -99 đến 100 (%).');
  return Math.round(n * 100) / 100;
}

// Công thức: thực tế = làm_tròn(số tiền × (1 + % / 100)).
// % lấy theo khách (nếu có cài riêng), không thì theo cấu hình chung.
export function applyFormula(amount, type, currency, customer, config) {
  const own = customer?.[`${type}_percent`];
  const percent = own !== null && own !== undefined ? own : config.formula[`${type}Percent`];
  if (!percent) return { amount, base: amount, percent: 0 };
  const step = config.formula.rounding[currency] || 1;
  const raw = amount * (1 + percent / 100);
  const final = Math.max(step, Math.round(raw / step) * step);
  return { amount: final, base: amount, percent };
}
