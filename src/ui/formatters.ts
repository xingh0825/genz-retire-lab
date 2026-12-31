import type { DisplayBasis, MonetaryPair, SurvivalGrade } from '../engine';

/** 根据展示口径（现值 Real / 名义 Nominal）提取对应数值 */
export function pickBasisValue(pair: MonetaryPair, basis: DisplayBasis): number {
  return basis === 'real' ? pair.real : pair.nominal;
}

/** 格式化人民币整数（含千分位），如 "¥12,480" */
export function formatYuan(value: number, showSign = false): string {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round(value);
  const abs = Math.abs(rounded).toLocaleString('zh-CN');
  if (rounded < 0) return `-¥${abs}`;
  if (showSign && rounded > 0) return `+¥${abs}`;
  return `¥${abs}`;
}

/** 格式化为“万元”紧凑口径，适用于 KPI 卡片与坐标轴刻度 */
export function formatWan(value: number, digits = 1, showSign = false): string {
  if (!Number.isFinite(value)) return '—';
  const wan = value / 10_000;
  const abs = Math.abs(wan);
  const formatted =
    abs >= 1_000
      ? `${(abs / 100).toFixed(1)}百万`
      : `${abs.toFixed(digits)}万`;
  if (value < 0) return `-${formatted}`;
  if (showSign && value > 0) return `+${formatted}`;
  return formatted;
}

/** 坐标轴简短刻度标签 */
export function formatAxisWan(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Math.abs(value) < 1) return '0';
  const wan = value / 10_000;
  if (Math.abs(wan) >= 1000) return `${(wan / 1000).toFixed(1)}千万`;
  return `${Math.round(wan)}万`;
}

/** 格式化百分比（入参为 0..1 比例） */
export function formatPercent(ratio: number, digits = 1, showSign = false): string {
  if (!Number.isFinite(ratio)) return '—';
  const pct = ratio * 100;
  const abs = Math.abs(pct).toFixed(digits);
  if (pct < 0) return `-${abs}%`;
  if (showSign && pct > 0) return `+${abs}%`;
  return `${abs}%`;
}

/** 将总月数格式化为“X岁”或“X岁Y个月” */
export function formatAgeMonths(totalMonths: number): string {
  const safe = Math.max(0, Math.round(totalMonths));
  const years = Math.floor(safe / 12);
  const months = safe % 12;
  return months === 0 ? `${years}岁` : `${years}岁${months}个月`;
}

/** 将评级映射为语义状态类名 */
export function gradeToneClass(grade: SurvivalGrade): 'tone-safe' | 'tone-warn' | 'tone-danger' {
  if (grade === 'S' || grade === 'A') return 'tone-safe';
  if (grade === 'B+' || grade === 'B-') return 'tone-warn';
  return 'tone-danger';
}

/** 安全 HTML 转义，防止用户自定义的父母名称或事件备注引入 XSS */
export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
