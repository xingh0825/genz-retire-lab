import type { DisplayBasis, WealthTrajectoryPoint } from '../../engine';
import { formatAxisWan, formatWan } from '../formatters';

export interface FanChartOptions {
  trajectories: WealthTrajectoryPoint[];
  retirementAge: number;
  basis: DisplayBasis;
}

/**
 * 构建高分辨率交互式 SVG 置信区间扇形图（P10 / P25 / P50 / P75 / P90）
 * 支持鼠标悬停十字准星与键盘左右方向键逐岁检查，附带可展开的无障碍数据表。
 */
export function renderFanChart(container: HTMLElement, options: FanChartOptions): void {
  const { trajectories, retirementAge, basis } = options;
  if (trajectories.length === 0) {
    container.innerHTML = `<div class="empty-state">暂无轨迹数据</div>`;
    return;
  }

  const W = 820;
  const H = 310;
  const PAD = { top: 20, right: 20, bottom: 34, left: 66 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const minAge = trajectories[0].age;
  const maxAge = trajectories[trajectories.length - 1].age;
  const ageSpan = Math.max(1, maxAge - minAge);

  const bands = trajectories.map((pt) => (basis === 'real' ? pt.real : pt.nominal));
  let maxVal = 100_000;
  for (const b of bands) {
    if (b.p90 > maxVal) maxVal = b.p90;
  }
  maxVal *= 1.08;

  const xOf = (age: number) => PAD.left + ((age - minAge) / ageSpan) * plotW;
  const yOf = (val: number) => PAD.top + plotH - (Math.max(0, val) / maxVal) * plotH;

  const makeLinePath = (selector: (i: number) => number) =>
    trajectories
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${xOf(pt.age).toFixed(1)},${yOf(selector(i)).toFixed(1)}`)
      .join(' ');

  const makeAreaPath = (upper: (i: number) => number, lower: (i: number) => number) => {
    const topPts = trajectories.map(
      (pt, i) => `${i === 0 ? 'M' : 'L'}${xOf(pt.age).toFixed(1)},${yOf(upper(i)).toFixed(1)}`,
    );
    const botPts: string[] = [];
    for (let i = trajectories.length - 1; i >= 0; i--) {
      botPts.push(`L${xOf(trajectories[i].age).toFixed(1)},${yOf(lower(i)).toFixed(1)}`);
    }
    return `${topPts.join(' ')} ${botPts.join(' ')} Z`;
  };

  const outerBand = makeAreaPath((i) => bands[i].p90, (i) => bands[i].p10);
  const innerBand = makeAreaPath((i) => bands[i].p75, (i) => bands[i].p25);
  const lineP90 = makeLinePath((i) => bands[i].p90);
  const lineP50 = makeLinePath((i) => bands[i].p50);
  const lineP10 = makeLinePath((i) => bands[i].p10);

  const yTicks = 4;
  const yGridSvg: string[] = [];
  for (let k = 0; k <= yTicks; k++) {
    const val = (maxVal / yTicks) * k;
    const y = yOf(val);
    yGridSvg.push(
      `<line x1="${PAD.left}" y1="${y.toFixed(1)}" x2="${W - PAD.right}" y2="${y.toFixed(1)}" stroke="var(--chart-grid)" stroke-width="1" />`,
      `<text x="${PAD.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="chart-axis-text">${formatAxisWan(val)}</text>`,
    );
  }

  const xTickAges: number[] = [];
  for (let age = Math.ceil(minAge / 10) * 10; age <= maxAge; age += 10) {
    xTickAges.push(age);
  }
  if (!xTickAges.includes(minAge)) xTickAges.unshift(minAge);
  if (!xTickAges.includes(maxAge)) xTickAges.push(maxAge);

  const xGridSvg = xTickAges
    .map((age) => {
      const x = xOf(age);
      return `<text x="${x.toFixed(1)}" y="${H - 10}" text-anchor="middle" class="chart-axis-text">${age}岁</text>`;
    })
    .join('');

  const showRetLine = retirementAge >= minAge && retirementAge <= maxAge;
  const retX = xOf(retirementAge);
  const retLineSvg = showRetLine
    ? `<line x1="${retX.toFixed(1)}" y1="${PAD.top}" x2="${retX.toFixed(1)}" y2="${PAD.top + plotH}" stroke="var(--warning)" stroke-width="1.3" stroke-dasharray="5 4" />
       <text x="${(retX + 6).toFixed(1)}" y="${PAD.top + 13}" class="chart-axis-text" style="fill: var(--warning-text);">退休 ${retirementAge}岁</text>`
    : '';

  const zeroY = yOf(0);
  const defaultIdx = Math.min(
    trajectories.length - 1,
    Math.max(0, trajectories.findIndex((p) => p.age === retirementAge)),
  );

  // 5年里程碑无障碍数据表
  const milestoneRows = trajectories
    .filter((pt, idx) => idx === 0 || idx === trajectories.length - 1 || pt.age === retirementAge || pt.age % 5 === 0)
    .map((pt) => {
      const b = basis === 'real' ? pt.real : pt.nominal;
      return `<tr>
        <td>${pt.age}岁 (${pt.year})</td>
        <td>${formatWan(b.p10)}</td>
        <td>${formatWan(b.p25)}</td>
        <td>${formatWan(b.p50)}</td>
        <td>${formatWan(b.p75)}</td>
        <td>${formatWan(b.p90)}</td>
      </tr>`;
    })
    .join('');

  const basisLabel = basis === 'real' ? '现值购买力' : '名义金额';

  container.innerHTML = `
    <div class="chart-wrap">
      <svg
        class="chart-svg"
        viewBox="0 0 ${W} ${H}"
        role="img"
        tabindex="0"
        aria-label="资产净值蒙特卡洛分位数扇形图（${basisLabel}口径），使用左右方向键查看各年龄数值"
        id="fan-chart-svg"
      >
        ${yGridSvg.join('')}
        ${xGridSvg}
        <line x1="${PAD.left}" y1="${zeroY.toFixed(1)}" x2="${W - PAD.right}" y2="${zeroY.toFixed(1)}" stroke="var(--chart-zero)" stroke-width="1.2" />
        <path d="${outerBand}" fill="var(--chart-band-outer)" />
        <path d="${innerBand}" fill="var(--chart-band-inner)" />
        <path d="${lineP90}" fill="none" stroke="var(--accent)" stroke-width="1.7" stroke-dasharray="2 4" />
        <path d="${lineP50}" fill="none" stroke="var(--accent-info)" stroke-width="2.4" />
        <path d="${lineP10}" fill="none" stroke="var(--danger)" stroke-width="1.9" stroke-dasharray="6 4" />
        ${retLineSvg}
        <g id="fan-crosshair" style="pointer-events: none;">
          <line id="fan-ch-line" x1="0" y1="${PAD.top}" x2="0" y2="${PAD.top + plotH}" stroke="var(--text-muted)" stroke-width="1" stroke-dasharray="3 3" opacity="0" />
          <circle id="fan-ch-p90" r="3.5" fill="var(--accent)" opacity="0" />
          <circle id="fan-ch-p50" r="4.5" fill="var(--accent-info)" stroke="var(--surface)" stroke-width="1.5" opacity="0" />
          <circle id="fan-ch-p10" r="3.5" fill="var(--danger)" opacity="0" />
        </g>
        <rect id="fan-hit-area" x="${PAD.left}" y="${PAD.top}" width="${plotW}" height="${plotH}" fill="transparent" />
      </svg>
      <div class="chart-readout" id="fan-readout" aria-live="polite"></div>
    </div>
    <details class="a11y-table-wrap">
      <summary class="a11y-summary">查看分位数数据表（每 5 年里程碑 · ${basisLabel}）</summary>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>年龄 (年份)</th>
              <th>P10 悲观</th>
              <th>P25 偏保守</th>
              <th>P50 中性</th>
              <th>P75 偏乐观</th>
              <th>P90 乐观</th>
            </tr>
          </thead>
          <tbody>${milestoneRows}</tbody>
        </table>
      </div>
    </details>
  `;

  const svg = container.querySelector<SVGSVGElement>('#fan-chart-svg');
  const hitArea = container.querySelector<SVGRectElement>('#fan-hit-area');
  const chLine = container.querySelector<SVGLineElement>('#fan-ch-line');
  const chP90 = container.querySelector<SVGCircleElement>('#fan-ch-p90');
  const chP50 = container.querySelector<SVGCircleElement>('#fan-ch-p50');
  const chP10 = container.querySelector<SVGCircleElement>('#fan-ch-p10');
  const readout = container.querySelector<HTMLElement>('#fan-readout');

  if (!svg || !hitArea || !chLine || !chP90 || !chP50 || !chP10 || !readout) return;

  let activeIdx = defaultIdx;

  const updateCursor = (idx: number, showLine: boolean) => {
    const safeIdx = Math.max(0, Math.min(trajectories.length - 1, idx));
    activeIdx = safeIdx;
    const pt = trajectories[safeIdx];
    const b = bands[safeIdx];
    const x = xOf(pt.age);

    chLine.setAttribute('x1', x.toFixed(1));
    chLine.setAttribute('x2', x.toFixed(1));
    chP90.setAttribute('cx', x.toFixed(1));
    chP90.setAttribute('cy', yOf(b.p90).toFixed(1));
    chP50.setAttribute('cx', x.toFixed(1));
    chP50.setAttribute('cy', yOf(b.p50).toFixed(1));
    chP10.setAttribute('cx', x.toFixed(1));
    chP10.setAttribute('cy', yOf(b.p10).toFixed(1));

    const op = showLine ? '1' : '0';
    chLine.setAttribute('opacity', op);
    chP90.setAttribute('opacity', op);
    chP50.setAttribute('opacity', op);
    chP10.setAttribute('opacity', op);

    readout.innerHTML = `
      <span><strong>${pt.age}岁</strong> (${pt.year}) · ${basisLabel}</span>
      <span>P10 <strong style="color:var(--danger-text)">${formatWan(b.p10)}</strong></span>
      <span>P25 <strong>${formatWan(b.p25)}</strong></span>
      <span>P50 <strong style="color:var(--accent-info-text)">${formatWan(b.p50)}</strong></span>
      <span>P75 <strong>${formatWan(b.p75)}</strong></span>
      <span>P90 <strong style="color:var(--accent-text)">${formatWan(b.p90)}</strong></span>
    `;
  };

  updateCursor(defaultIdx, true);

  hitArea.addEventListener('pointermove', (ev) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((ev.clientX - rect.left) / rect.width) * W;
    const ratio = (relX - PAD.left) / plotW;
    const idx = Math.round(ratio * (trajectories.length - 1));
    updateCursor(idx, true);
  });

  svg.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      updateCursor(activeIdx - 1, true);
    } else if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      updateCursor(activeIdx + 1, true);
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      updateCursor(0, true);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      updateCursor(trajectories.length - 1, true);
    }
  });
}
