export const isPointType = (type) => type.calculation === 'points';

export const chargedAmount = (row, currency) => Math.round(row.amount * (isPointType(row.type)
  ? (row.type.pointPrice?.[currency] ?? 0)
  : (row.type.fee ?? 1)));

export const payoutAmount = (row, wins, currency) => isPointType(row.type)
  ? Math.round(row.amount * (row.type.pointPayout?.[currency] ?? row.type.rate ?? 0) * wins)
  : row.amount * row.type.rate * wins;
