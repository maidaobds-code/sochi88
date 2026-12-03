import { parseResults } from '../server/routes-lottery.js';

const date = process.argv[2] || '02-12-2026';
const url = `https://www.kqxs.vn/ngay-${date}`;
const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
if (!response.ok) throw new Error(`KQXS.vn trả về HTTP ${response.status}`);

const tables = parseResults(await response.text());
const count = tables.reduce((sum, table) => sum + table.prizes.reduce((n, prize) => n + prize.numbers.length, 0), 0);
if (!tables.length) throw new Error('Không đọc được bảng kết quả nào.');

console.log(`Nguồn: ${url}`);
for (const table of tables) console.log(`PASS ${table.region}: ${table.prizes.length} giải`);
console.log(`PASS tổng số đọc được: ${count}`);
