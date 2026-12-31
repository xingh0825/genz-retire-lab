/**
 * 确定性伪随机数生成器（Mulberry32）
 * 严格禁止引擎内部调用 Math.random()，确保所有蒙特卡洛结果与报告可复现、可审计。
 */
export function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Box-Muller 正态分布采样器
 * 对 u1 加 1e-12 下限保护，防止 log(0) 产生 -Infinity。
 */
export function sampleNormal(rng: () => number, mean = 0, stdDev = 1): number {
  if (stdDev <= 0) return mean;
  const u1 = Math.max(rng(), 1e-12);
  const u2 = rng();
  const z0 = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + stdDev * z0;
}

/** 区间钳位工具 */
export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
