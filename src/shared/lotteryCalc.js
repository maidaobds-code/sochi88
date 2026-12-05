export const isPointType = (type) => type.calculation === 'points';

export const chargedAmount = (row, currency) => Math.round(row.amount * (row.type.pointPrice?.[currency] ?? row.type.fee ?? 1));

export const payoutAmount = (row, wins, currency) => Math.round(row.amount * (row.type.pointPayout?.[currency] ?? row.type.rate ?? 0) * wins);
