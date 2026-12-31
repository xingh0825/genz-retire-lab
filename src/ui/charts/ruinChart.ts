import type { RuinedAgeBin } from '../../engine';
import { formatPercent } from '../formatters';
import { ICONS } from '../icons';

export interface RuinChartOptions {
  bins: RuinedAgeBin[];
  ruinedCount: number;
  iterations: number;
  retirementAge: number;
  maxAge: number;
}

/**
 * 资金耗尽年龄分布直方图 + 累计破产概率曲线
 */
export function renderRuinChart(container: HTMLElement, options: RuinChartOptions): void {
  const { bins, ruinedCount, iterations, retirementAge, maxAge } = options;

  if (ruinedCount === 0 || bins.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        ${ICONS.check}
        <strong style="color:var(--text);">当前种子下全部 ${iterations} 条路径均未发生资金耗尽</strong>
        <span>建议尝试切换「退休窗口连续熊市」或提高护理通胀，测试防线尾部承压能力。</span>
      </div>
    `;
    return;
  }

  const W = 480;
  const H = 220;
  const PAD = { top: 18, right: 44, bottom: 30, left: 42 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const minAge = Math.min(retirementAge, bins[0].age);
  const ageCount = Math.max(1, maxAge - minAge + 1);
  const barW = Math.max(2, plotW / ageCount - 1.5);

  const byAge = new Map<number, RuinedAgeBin>();
  let maxProb = 0.01;
  let maxCum = 0.05;
  for (const b of bins) {
    byAge.set(b.age, b);
    if (b.probability > maxProb) maxProb = b.probability;
    if (b.cumulativeProbability > maxCum) maxCum = b.cumulativeProbability;
  }
  maxProb *= 1.15;
  maxCum = Math.min(1, maxCum * 1.1);

  const xOf = (age: number) => PAD.left + ((age - minAge + 0.5) / ageCount) * plotW;
  const yProb = (p: number) => PAD.top + plotH - (p / maxProb) * plotH;
  const yCum = (p: number) => PAD.top + plotH - (p / maxCum) * plotH;

  const barsSvg: string[] = [];
  const cumPoints: string[] = [];
  let runningCum = 0;

  for (let age = minAge; age <= maxAge; age++) {
    const b = byAge.get(age);
    const x = xOf(age);
    if (b) {
      runningCum = b.cumulativeProbability;
      const y = yProb(b.probability);
      const h = PAD.top + plotH - y;
      barsSvg.push(
        `<rect x="${(x - barW / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="1.5" fill="var(--danger)" fill-opacity="0.72">
          <title>${age}岁耗尽：${b.count}条路径 (${formatPercent(b.probability)})，累计 ${formatPercent(b.cumulativeProbability)}</title>
        </rect>`,
      );
    }
    cumPoints.push(`${age === minAge ? 'M' : 'L'}${x.toFixed(1)},${yCum(runningCum).toFixed(1)}`);
  }

  const xTicks: number[] = [];
  const step = ageCount > 28 ? 10 : 5;
  for (let age = Math.ceil(minAge / step) * step; age <= maxAge; age += step) {
    xTicks.push(age);
  }
  const xTickSvg = xTicks
    .map(
      (age) =>
        `<text x="${xOf(age).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="chart-axis-text">${age}</text>`,
    )
    .join('');

  const leftLabels = [0, maxProb / 2, maxProb]
    .map(
      (p) =>
        `<text x="${PAD.left - 6}" y="${(yProb(p) + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${(p * 100).toFixed(1)}%</text>`,
    )
    .join('');

  const rightLabels = [0, maxCum]
    .map(
      (p) =>
        `<text x="${W - PAD.right + 6}" y="${(yCum(p) + 4).toFixed(1)}" text-anchor="start" class="chart-axis-text" style="fill:var(--warning-text);">${(p * 100).toFixed(0)}%</text>`,
    )
    .join('');

  container.innerHTML = `
    <div class="chart-wrap">
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="资金耗尽年龄分布直方图与累计破产概率曲线">
        <line x1="${PAD.left}" y1="${PAD.top + plotH}" x2="${W - PAD.right}" y2="${PAD.top + plotH}" stroke="var(--border)" stroke-width="1" />
        <line x1="${PAD.left}" y1="${yProb(maxProb / 2).toFixed(1)}" x2="${W - PAD.right}" y2="${yProb(maxProb / 2).toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" />
        ${barsSvg.join('')}
        <path d="${cumPoints.join(' ')}" fill="none" stroke="var(--warning)" stroke-width="2" />
        ${leftLabels}
        ${rightLabels}
        ${xTickSvg}
      </svg>
    </div>
  `;
}
