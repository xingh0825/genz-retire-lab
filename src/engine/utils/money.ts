import type { MonetaryPair, PercentileBand } from '../types';

/** 由基准年现值（real）与累计通胀因子（cumCpi）构造双口径金额 */
export function makeMonetaryPairFromReal(real: number, cumCpi: number): MonetaryPair {
  return {
    real,
    nominal: real * cumCpi,
  };
}

/** 由当年名义值（nominal）与累计通胀因子（cumCpi）构造双口径金额 */
export function makeMonetaryPairFromNominal(nominal: number, cumCpi: number): MonetaryPair {
  const safeCpi = cumCpi > 0 ? cumCpi : 1;
  return {
    real: nominal / safeCpi,
    nominal,
  };
}

/**
 * 计算已升序排列数组的分位数（线性插值法）
 * @param sortedValues 已按升序排列的数值数组
 * @param p 分位点，范围 [0, 1]
 */
export function percentile(sortedValues: readonly number[], p: number): number {
  const n = sortedValues.length;
  if (n === 0) return 0;
  if (p <= 0) return sortedValues[0];
  if (p >= 1) return sortedValues[n - 1];
  const idx = p * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedValues[lo];
  const weight = idx - lo;
  return sortedValues[lo] * (1 - weight) + sortedValues[hi] * weight;
}

/** 计算 P10/P25/P50/P75/P90 分位数及均值 */
export function computePercentileBand(values: readonly number[] | Float64Array): PercentileBand {
  const n = values.length;
  if (n === 0) {
    return { p10: 0, p25: 0, p50: 0, p75: 0, p90: 0, mean: 0 };
  }
  const sorted = Array.from(values).sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += sorted[i];
  }
  return {
    p10: percentile(sorted, 0.10),
    p25: percentile(sorted, 0.25),
    p50: percentile(sorted, 0.50),
    p75: percentile(sorted, 0.75),
    p90: percentile(sorted, 0.90),
    mean: sum / n,
  };
}

/** 仅用于公式透明面板展示的四舍五入（保留两位小数），核心计算过程保持全精度 */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
