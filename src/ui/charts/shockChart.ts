import type { DisplayBasis, ShockYearCashflow } from '../../engine';
import { formatAxisWan, formatWan } from '../formatters';
import { ICONS } from '../icons';

export interface ShockChartOptions {
  timeline: ShockYearCashflow[];
  basis: DisplayBasis;
}

/**
 * 健康失能护工通胀与父母养老冲击波堆叠柱状图
 */
export function renderShockChart(container: HTMLElement, options: ShockChartOptions): void {
  const { timeline, basis } = options;
  if (timeline.length === 0) {
    container.innerHTML = `<div class="empty-state">暂无冲击现金流数据</div>`;
    return;
  }

  const getVals = (row: ShockYearCashflow) => {
    const self =
      basis === 'real'
        ? row.selfMedicalAndCareReal + row.selfHedgePremiumReal
        : row.selfMedicalAndCareNominal + row.selfHedgePremiumNominal;
    const parentSupport = basis === 'real' ? row.parentSupportReal : row.parentSupportNominal;
    const parentCare =
      basis === 'real' ? row.parentMedicalAndCareReal : row.parentMedicalAndCareNominal;
    return { self, parentSupport, parentCare, total: self + parentSupport + parentCare };
  };

  let maxTotal = 0;
  for (const r of timeline) {
    const t = getVals(r).total;
    if (t > maxTotal) maxTotal = t;
  }

  if (maxTotal <= 0) {
    container.innerHTML = `
      <div class="empty-state">
        ${ICONS.info}
        <strong style="color:var(--text);">当前未开启健康失能或父母养老冲击卡牌</strong>
        <span>请在左侧「负债端风控卡牌」中开启对应选项，观察中年与晚年现金流峰值。</span>
      </div>
    `;
    return;
  }

  maxTotal *= 1.12;
  const W = 520;
  const H = 225;
  const PAD = { top: 16, right: 16, bottom: 30, left: 56 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const n = timeline.length;
  const stepW = plotW / Math.max(1, n);
  const barW = Math.max(2, stepW * 0.72);

  const yOf = (v: number) => PAD.top + plotH - (v / maxTotal) * plotH;

  const barsSvg = timeline
    .map((row, i) => {
      const vals = getVals(row);
      if (vals.total <= 0) return '';
      const x = PAD.left + i * stepW + (stepW - barW) / 2;

      const y1 = yOf(vals.parentSupport);
      const h1 = PAD.top + plotH - y1;
      const y2 = yOf(vals.parentSupport + vals.parentCare);
      const h2 = y1 - y2;
      const y3 = yOf(vals.total);
      const h3 = y2 - y3;

      const tip = `${row.age}岁(${row.year})：合计 ${formatWan(vals.total)}｜本人健康 ${formatWan(vals.self)}｜父母医疗照护 ${formatWan(vals.parentCare)}｜父母生活补贴 ${formatWan(vals.parentSupport)}`;
      return `<g>
        <title>${tip}</title>
        ${h1 > 0.5 ? `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${barW.toFixed(1)}" height="${h1.toFixed(1)}" fill="var(--warning)" />` : ''}
        ${h2 > 0.5 ? `<rect x="${x.toFixed(1)}" y="${y2.toFixed(1)}" width="${barW.toFixed(1)}" height="${h2.toFixed(1)}" fill="var(--danger)" />` : ''}
        ${h3 > 0.5 ? `<rect x="${x.toFixed(1)}" y="${y3.toFixed(1)}" width="${barW.toFixed(1)}" height="${h3.toFixed(1)}" fill="var(--accent-info)" />` : ''}
      </g>`;
    })
    .join('');

  const yGridSvg = [0, maxTotal / 2, maxTotal]
    .map(
      (v) =>
        `<line x1="${PAD.left}" y1="${yOf(v).toFixed(1)}" x2="${W - PAD.right}" y2="${yOf(v).toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" />
         <text x="${PAD.left - 7}" y="${(yOf(v) + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${formatAxisWan(v)}</text>`,
    )
    .join('');

  const minAge = timeline[0].age;
  const maxAge = timeline[n - 1].age;
  const xTicks: string[] = [];
  for (let age = Math.ceil(minAge / 10) * 10; age <= maxAge; age += 10) {
    const idx = age - minAge;
    const x = PAD.left + idx * stepW + stepW / 2;
    xTicks.push(
      `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" class="chart-axis-text">${age}岁</text>`,
    );
  }

  container.innerHTML = `
    <div class="chart-wrap">
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="健康失能与父母养老冲击现金流堆叠柱状图">
        ${yGridSvg}
        ${barsSvg}
        ${xTicks.join('')}
      </svg>
    </div>
  `;
}
