import test from 'node:test';
import assert from 'node:assert/strict';
import { isLotteryUpdateWindow, vietnamDate } from '../src/shared/lotterySchedule.js';

test('khung cập nhật là 18–19 giờ Việt Nam, tương ứng 20–21 giờ Nhật', () => {
  assert.equal(vietnamDate(new Date('2026-12-03T11:00:00Z')), '2026-12-03');
  assert.equal(isLotteryUpdateWindow(new Date('2026-12-03T11:00:00Z')), true);
  assert.equal(isLotteryUpdateWindow(new Date('2026-12-03T11:59:59Z')), true);
  assert.equal(isLotteryUpdateWindow(new Date('2026-12-03T12:00:00Z')), false);
});
