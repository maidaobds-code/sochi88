const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';

function vietnamParts(value = new Date()) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: VN_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(value).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
}

export function vietnamDate(value = new Date()) {
  const parts = vietnamParts(value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// 18:00–19:00 Việt Nam tương ứng 20:00–21:00 Nhật Bản.
export function isLotteryUpdateWindow(value = new Date()) {
  return Number(vietnamParts(value).hour) === 18;
}
