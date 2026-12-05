import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, validateConfig } from '../src/shared/config.js';
import { parseResults } from '../server/routes-lottery.js';
import { chargedAmount, payoutAmount } from '../src/shared/lotteryCalc.js';

test('cấu hình mặc định có đủ Đề, Lô và các loại Xiên', () => {
  const config = validateConfig(DEFAULT_CONFIG);
  assert.deepEqual(config.lottery.types.map((type) => type.key), ['de', 'nhat', 'lo', 'xien2', 'xien3', 'xien4']);
  assert.equal(config.lottery.types.find((type) => type.key === 'de').mode, 'special');
  assert.equal(config.lottery.types.find((type) => type.key === 'nhat').mode, 'first');
  assert.equal(config.lottery.types.find((type) => type.key === 'lo').mode, 'all');
  assert.equal(config.lottery.types.find((type) => type.key === 'lo').calculation, 'points');
  assert.equal(config.lottery.types.find((type) => type.key === 'lo').pointPrice.VND, 21_800);
  assert.equal(config.lottery.types.find((type) => type.key === 'lo').pointPayout.VND, 80_000);
  assert.equal(config.lottery.types.find((type) => type.key === 'xien2').count, 2);
  assert.equal(config.lottery.types.find((type) => type.key === 'de').fee, 0.85);
  assert.deepEqual(config.lottery.pointAliases, ['d', 'điểm', 'diem']);
  assert.equal(config.units.VND.some((unit) => unit.word === 'd'), false);
  assert.equal(config.lottery.types.some((type) => type.aliases.includes('d')), false);
  assert.equal(config.lottery.types.find((type) => type.key === 'lo').fee, 21.8);
});

test('không cho phép đơn giá điểm không hợp lệ', () => {
  const input = structuredClone(DEFAULT_CONFIG);
  input.lottery.types.find((type) => type.key === 'lo').pointPrice.VND = -1;
  assert.throws(() => validateConfig(input), /Đơn giá điểm VND/);
});

test('không cho phép viết tắt bị trùng', () => {
  const input = structuredClone(DEFAULT_CONFIG);
  input.lottery.types.find((type) => type.key === 'lo').aliases.push('de');
  assert.throws(() => validateConfig(input), /bị trùng/);
});

test('không cho phép tỉ lệ âm', () => {
  const input = structuredClone(DEFAULT_CONFIG);
  input.lottery.types[0].rate = -1;
  assert.throws(() => validateConfig(input), /Tỉ lệ/);
});

test('cho phép đối chứng 2 số cuối giải nhất', () => {
  const input = structuredClone(DEFAULT_CONFIG);
  input.lottery.types[0].mode = 'first';
  assert.equal(validateConfig(input).lottery.types[0].mode, 'first');
});

test('Lô dùng số tiền thật theo từng loại tiền cho mỗi điểm', () => {
  const row = { amount: 10, type: { calculation: 'points', pointPrice: { VND: 21_000 }, pointPayout: { VND: 80_000 } } };
  assert.equal(chargedAmount(row, 'VND'), 210_000);
  assert.equal(payoutAmount(row, 1, 'VND'), 800_000);
  assert.equal(payoutAmount(row, 2, 'VND'), 1_600_000);
});

test('Đề, Nhất và Xiên dùng chung công thức phế/trả theo điểm', () => {
  const row = { amount: 100, type: { calculation: 'multiplier', pointPrice: { VND: 0.85 }, pointPayout: { VND: 70 } } };
  assert.equal(chargedAmount(row, 'VND'), 85);
  assert.equal(payoutAmount(row, 1, 'VND'), 7_000);
});

test('giữ nguyên phế Lô, không tự đổi 21.800 thành 21,8 hoặc ngược lại', () => {
  const fullAmount = structuredClone(DEFAULT_CONFIG);
  fullAmount.lottery.types.find((type) => type.key === 'lo').pointPrice.VND = 21_800;
  assert.equal(validateConfig(fullAmount).lottery.types.find((type) => type.key === 'lo').pointPrice.VND, 21_800);
  const decimalAmount = structuredClone(DEFAULT_CONFIG);
  decimalAmount.lottery.types.find((type) => type.key === 'lo').pointPrice.VND = 21.8;
  assert.equal(validateConfig(decimalAmount).lottery.types.find((type) => type.key === 'lo').pointPrice.VND, 21.8);
});

test('đọc bảng kết quả và giữ số 0 ở đầu', () => {
  const html = `
    <table id="result_1">
      <caption><h2>Xổ số Miền Bắc Thứ Tư 02-12-2026</h2></caption>
      <tr><td>Giải</td><td><span class="wrap-text">Miền Bắc</span></td></tr>
      <tr><td>Đặc biệt</td><td><span class="number" data-value="87304">87304</span></td></tr>
      <tr><td>Giải sáu</td><td><span class="number" data-value="019">019</span></td></tr>
    </table>`;
  const tables = parseResults(html);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].region, 'Miền Bắc');
  assert.equal(tables[0].prizes[0].numbers[0].value, '87304');
  assert.equal(tables[0].prizes[1].numbers[0].value, '019');
});
