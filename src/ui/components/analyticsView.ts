import type { DisplayBasis, SandboxOutput } from '../../engine';
import { renderFanChart } from '../charts/fanChart';
import { renderRuinChart } from '../charts/ruinChart';
import { renderShockChart } from '../charts/shockChart';
import {
  escapeHtml,
  formatAgeMonths,
  formatPercent,
  formatWan,
  formatYuan,
  gradeToneClass,
  pickBasisValue,
} from '../formatters';
import { ICONS } from '../icons';

export interface AnalyticsViewOptions {
  output: SandboxOutput;
  basis: DisplayBasis;
  onOpenFormulaDrawer: () => void;
}

/**
 * 渲染右侧主分析视图：
 * 1) 4 张核心 KPI 生存战力卡片
 * 2) 蒙特卡洛分位数扇形图（支持键盘/悬停交互与无障碍表格）
 * 3) 资金耗尽分布 & SoRR 诊断 | 6 因子 CRN 消融归因与 Top 2 破局建议
 * 4) 第三支柱盈亏平衡仪 | 健康与父母冲击现金流堆叠图
 * 5) Phase 2 扩展契约路线图
 */
export function renderAnalyticsView(container: HTMLElement, options: AnalyticsViewOptions): void {
  const { output, basis, onOpenFormulaDrawer } = options;
  const { pensionResult, pillar3Result, shockSummary, monteCarloResult, reportResult } = output;

  const basisLabel = basis === 'real' ? '现值购买力' : '名义金额';
  const gradeTone = gradeToneClass(reportResult.grade);
  const elig = pensionResult.eligibility;

  // 养老金组成占比
  const basicVal = pickBasisValue(pensionResult.firstMonthPension.basic, basis);
  const acctVal = pickBasisValue(pensionResult.firstMonthPension.personalAccount, basis);
  const totalPensionMonthly = pickBasisValue(pensionResult.firstMonthPension.total, basis);
  const basicPct = totalPensionMonthly > 0 ? (basicVal / totalPensionMonthly) * 100 : 50;
  const acctPct = Math.max(0, 100 - basicPct);

  const termBand = basis === 'real' ? monteCarloResult.terminalWealth.real : monteCarloResult.terminalWealth.nominal;
  const topRisk = reportResult.topRiskTrigger;

  // 消融条形图最大参考值
  const maxAblation = Math.max(
    0.05,
    ...reportResult.riskAttributions.map((r) => Math.max(0, r.survivalGainWhenAblated)),
  );
  const maxWealthAblation = Math.max(
    1,
    ...reportResult.riskAttributions.map((r) => Math.max(0, r.p50TerminalWealthGainReal)),
  );

  const ablationHtml = reportResult.riskAttributions
    .map((item) => {
      const hasProbGain = item.survivalGainWhenAblated > 0.0001;
      const pctWidth = hasProbGain
        ? Math.min(100, (item.survivalGainWhenAblated / maxAblation) * 100)
        : Math.max(0, Math.min(100, (item.p50TerminalWealthGainReal / maxWealthAblation) * 100));
      const fillCls = hasProbGain ? '' : 'neutral';
      const deltaText = hasProbGain
        ? `存活率 +${formatPercent(item.survivalGainWhenAblated)}`
        : item.p50TerminalWealthGainReal > 0
          ? `P50终值 +${formatWan(item.p50TerminalWealthGainReal)}`
          : '影响极小';
      return `
        <div class="ablation-row">
          <div class="ablation-head">
            <span class="ablation-label">
              ${escapeHtml(item.label)}
              ${item.criticalAge !== null ? `<span class="chip">${Math.round(item.criticalAge)}岁</span>` : ''}
            </span>
            <span class="ablation-delta">${deltaText}</span>
          </div>
          <div class="bar-track"><div class="bar-fill ${fillCls}" style="width:${pctWidth.toFixed(1)}%;"></div></div>
        </div>
      `;
    })
    .join('');

  const recsHtml =
    reportResult.topRecommendations.length === 0
      ? `<div class="empty-state">${ICONS.check}<span>当前参数下各项杠杆均已触顶或空间有限。</span></div>`
      : reportResult.topRecommendations
          .map(
            (rec, idx) => `
          <div class="rec-item">
            <div class="rec-head">
              <span class="rec-title">破局招 #${idx + 1}：${escapeHtml(rec.label)}</span>
              <span class="pill pill-safe">存活率 ${formatPercent(rec.survivalProbabilityDelta, 1, true)}</span>
            </div>
            <p class="rec-desc">${escapeHtml(rec.description)}</p>
            <span class="field-hint mono-num">P50 终值现值变化：${formatWan(rec.p50TerminalWealthDeltaReal, 1, true)}</span>
          </div>
        `,
          )
          .join('');

  const allLeversRows = reportResult.allLevers
    .map(
      (l) => `<tr>
        <td class="text-col">${escapeHtml(l.label)}${l.applicable ? '' : '（已达上限）'}</td>
        <td>${formatPercent(l.survivalProbabilityDelta, 1, true)}</td>
        <td>${formatWan(l.p50TerminalWealthDeltaReal, 1, true)}</td>
      </tr>`,
    )
    .join('');

  // 第三支柱比较卡片
  const p3Html = pillar3Result
    ? (() => {
        const p3Term = pickBasisValue(pillar3Result.pillar3AfterTaxTerminal, basis);
        const freeTerm = pickBasisValue(pillar3Result.freeMarketAfterTaxTerminal, basis);
        const diff = pickBasisValue(pillar3Result.netAdvantage, basis);
        const maxBar = Math.max(1, p3Term, freeTerm);
        const cappedBadge = pillar3Result.cappedWarning
          ? `<span class="pill pill-warn">已按1.2万封顶</span>`
          : '';
        return `
          <div class="section-head">
            <div>
              <h2 class="section-title">${ICONS.lock} 第三支柱（个人养老金）节税精算</h2>
              <p class="section-desc">严格等额税后投入对比（领取期扣 3% 个人所得税）</p>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${cappedBadge}
              <span class="pill ${pillar3Result.isWorthMaxingOut ? 'pill-safe' : 'pill-danger'}">
                ${pillar3Result.isWorthMaxingOut ? '具备节税正期望' : '当前收益差下不划算'}
              </span>
            </div>
          </div>
          <div class="diag-metrics">
            <div class="mini-stat">
              <div class="mini-stat-label">当期年节税</div>
              <div class="mini-stat-val">${formatYuan(pillar3Result.annualTaxSaved)}</div>
            </div>
            <div class="mini-stat">
              <div class="mini-stat-label">净收益差 (${basisLabel})</div>
              <div class="mini-stat-val" style="color:${diff >= 0 ? 'var(--accent-text)' : 'var(--danger-text)'};">${formatWan(diff, 2, true)}</div>
            </div>
            <div class="mini-stat">
              <div class="mini-stat-label">盈亏平衡收益率</div>
              <div class="mini-stat-val">${formatPercent(pillar3Result.breakevenPillar3Return, 2)}</div>
            </div>
          </div>
          <div class="ablation-list">
            <div class="ablation-row">
              <div class="ablation-head">
                <span class="ablation-label">个人养老金税后终值</span>
                <span class="ablation-delta">${formatWan(p3Term, 2)}</span>
              </div>
              <div class="bar-track"><div class="bar-fill safe" style="width:${((p3Term / maxBar) * 100).toFixed(1)}%;"></div></div>
            </div>
            <div class="ablation-row">
              <div class="ablation-head">
                <span class="ablation-label">场外自由定投税后终值</span>
                <span class="ablation-delta">${formatWan(freeTerm, 2)}</span>
              </div>
              <div class="bar-track"><div class="bar-fill neutral" style="width:${((freeTerm / maxBar) * 100).toFixed(1)}%;"></div></div>
            </div>
          </div>
          <p class="pillar3-verdict">${escapeHtml(pillar3Result.verdictSummary)}</p>
        `;
      })()
    : `<div class="empty-state">未启用第三支柱测算</div>`;

  const sorr = monteCarloResult.sequenceRiskDiagnostics;

  container.innerHTML = `
    <section class="kpi-strip" aria-label="核心养老战力指标">
      <article class="card kpi-card">
        <div class="kpi-label">
          <span>养老生存评级</span>
          <span class="pill ${gradeTone === 'tone-safe' ? 'pill-safe' : gradeTone === 'tone-warn' ? 'pill-warn' : 'pill-danger'}">终点 ${monteCarloResult.maxAge}岁</span>
        </div>
        <div class="kpi-main">
          <span class="grade-badge ${gradeTone}">${reportResult.grade}</span>
          <span class="kpi-value">${formatPercent(reportResult.headlineSurvivalProb, 1)}</span>
        </div>
        <div class="prob-row">
          <span>85岁 ${formatPercent(monteCarloResult.survivalProbabilities.age85, 0)}</span>
          <span>90岁 ${formatPercent(monteCarloResult.survivalProbabilities.age90, 0)}</span>
          <span>95岁 ${formatPercent(monteCarloResult.survivalProbabilities.age95, 0)}</span>
        </div>
      </article>

      <article class="card kpi-card">
        <div class="kpi-label">
          <span>首月基本养老金 (${basisLabel})</span>
          <span class="pill ${elig.canReceiveMonthlyPension ? 'pill-info' : 'pill-danger'}">
            ${elig.canReceiveMonthlyPension ? `${elig.effectiveClaimAge}岁起领` : '未达年限'}
          </span>
        </div>
        <div class="kpi-main">
          <span class="kpi-value">${formatYuan(totalPensionMonthly)}</span>
          <span class="kpi-sub">/月</span>
        </div>
        <div class="split-bar" aria-hidden="true">
          <div class="split-bar-basic" style="width:${basicPct.toFixed(1)}%;"></div>
          <div class="split-bar-acct" style="width:${acctPct.toFixed(1)}%;"></div>
        </div>
        <div class="kpi-sub mono-num">
          基础 ${Math.round(basicPct)}% · 账户 ${Math.round(acctPct)}% · 门槛 ${elig.requiredMinYears}年（法定 ${formatAgeMonths(elig.statutoryRetirementAgeMonths)}）
        </div>
      </article>

      <article class="card kpi-card">
        <div class="kpi-label">
          <span>${monteCarloResult.maxAge}岁终点净值 (${basisLabel})</span>
          <span class="pill pill-info">P50 中性</span>
        </div>
        <div class="kpi-main">
          <span class="kpi-value">${formatWan(termBand.p50)}</span>
        </div>
        <div class="kpi-sub mono-num">
          P10 悲观 ${formatWan(termBand.p10)} ｜ P90 乐观 ${formatWan(termBand.p90)}
        </div>
      </article>

      <article class="card kpi-card">
        <div class="kpi-label">
          <span>最大风险归因 (Top Risk)</span>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-kpi-formula" style="padding:2px 6px;">${ICONS.book} 审计</button>
        </div>
        <div class="kpi-main">
          <span class="kpi-value" style="font-size:1.05rem;line-height:1.3;font-family:var(--font-sans);">
            ${topRisk ? escapeHtml(topRisk.label) : '防线暂未出现显著击穿风险'}
          </span>
        </div>
        <div class="kpi-sub mono-num">
          ${
            topRisk
              ? `消融后存活率 +${formatPercent(Math.max(0, topRisk.survivalGainWhenAblated))} · 关键节点 ${topRisk.criticalAge ?? '全程'}岁`
              : `已通过 ${monteCarloResult.iterations} 次随机路径压力测试`
          }
        </div>
      </article>
    </section>

    <section class="card" aria-label="蒙特卡洛资产净值轨迹">
      <div class="section-head">
        <div>
          <h2 class="section-title">${ICONS.chart} 资产净值轨迹（P10 / P25 / P50 / P75 / P90 · ${basisLabel}）</h2>
          <p class="section-desc">鼠标悬停或聚焦图表使用左右方向键查看逐岁数值；默认剔除通胀以消除长期“算命幻觉”。</p>
        </div>
        <div class="chart-legend" aria-label="图例">
          <span class="legend-item"><span class="legend-swatch dotted"></span>P90 乐观</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--accent-info);"></span>P50 中性</span>
          <span class="legend-item"><span class="legend-swatch dashed"></span>P10 悲观</span>
          <span class="legend-item"><span class="legend-swatch box" style="background:var(--chart-band-inner);"></span>P25–P75</span>
        </div>
      </div>
      <div id="fan-chart-mount"></div>
    </section>

    <div class="two-col-grid">
      <section class="card" aria-label="资金耗尽年龄分布与顺序风险诊断">
        <div class="section-head">
          <div>
            <h2 class="section-title">${ICONS.alert} 资金耗尽分布与顺序风险 (SoRR)</h2>
            <p class="section-desc">退休窗口遭遇负收益会放大本金不可逆损耗</p>
          </div>
          ${sorr.overlayApplied ? `<span class="pill pill-danger">已叠加熊市</span>` : `<span class="pill pill-info">Seed ${monteCarloResult.seed}</span>`}
        </div>
        <div class="diag-metrics">
          <div class="mini-stat">
            <div class="mini-stat-label">破产路径占比</div>
            <div class="mini-stat-val">${formatPercent(monteCarloResult.ruinedAgeDistribution.ruinProbability)}</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-label">中位耗尽年龄</div>
            <div class="mini-stat-val">${monteCarloResult.ruinedAgeDistribution.medianRuinedAge !== null ? `${Math.round(monteCarloResult.ruinedAgeDistribution.medianRuinedAge)}岁` : '无'}</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-label">SoRR 放大倍数</div>
            <div class="mini-stat-val">${sorr.sorrAmplificationRatio.toFixed(1)}×</div>
          </div>
        </div>
        <div id="ruin-chart-mount"></div>
        <p class="field-hint mono-num" style="margin-top:8px;">
          退休后前5年最差10%路径破产率 ${formatPercent(sorr.worstDecileEarlyReturnRuinProb)} vs 其余路径 ${formatPercent(sorr.otherPathsRuinProb)}
        </p>
      </section>

      <section class="card" aria-label="养老生存诊断报告与破局建议">
        <div class="section-head">
          <div>
            <h2 class="section-title">${ICONS.shield} 生存战力诊断与 Top 2 破局招</h2>
            <p class="section-desc">基于同种子（CRN）零噪声消融测试与敏感度排序</p>
          </div>
          <span class="pill ${gradeTone === 'tone-safe' ? 'pill-safe' : gradeTone === 'tone-warn' ? 'pill-warn' : 'pill-danger'}">${escapeHtml(reportResult.gradeLabel.split('（')[0])}</span>
        </div>
        <div class="ablation-list">${ablationHtml}</div>
        <div style="margin-top:16px;">
          <h3 style="font-size:0.86rem;margin-bottom:8px;">边际收益最高的前 2 条破局杠杆</h3>
          <div class="rec-list">${recsHtml}</div>
        </div>
        <details class="a11y-table-wrap">
          <summary class="a11y-summary">展开全部 4 条杠杆敏感度对照表</summary>
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr><th>杠杆动作</th><th>存活率变化</th><th>P50 终值变化</th></tr>
              </thead>
              <tbody>${allLeversRows}</tbody>
            </table>
          </div>
        </details>
      </section>
    </div>

    <div class="two-col-grid">
      <section class="card" aria-label="第三支柱个人养老金节税精算">${p3Html}</section>

      <section class="card" aria-label="健康失能与父母养老冲击现金流">
        <div class="section-head">
          <div>
            <h2 class="section-title">${ICONS.users} 负债端冲击现金流 (${basisLabel})</h2>
            <p class="section-desc">区分本人失能护工通胀与父母生活/医疗挤出（确定性期望值）</p>
          </div>
          <div class="chart-legend">
            <span class="legend-item"><span class="legend-swatch box" style="background:var(--accent-info);"></span>本人健康</span>
            <span class="legend-item"><span class="legend-swatch box" style="background:var(--danger);"></span>父母医疗/照护</span>
            <span class="legend-item"><span class="legend-swatch box" style="background:var(--warning);"></span>父母补贴</span>
          </div>
        </div>
        <div class="diag-metrics">
          <div class="mini-stat">
            <div class="mini-stat-label">本人健康累计</div>
            <div class="mini-stat-val">${formatWan(pickBasisValue(shockSummary.totalSelfHealthOutflow, basis))}</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-label">父母冲击累计</div>
            <div class="mini-stat-val">${formatWan(pickBasisValue(shockSummary.totalParentShockOutflow, basis))}</div>
          </div>
          <div class="mini-stat">
            <div class="mini-stat-label">峰值冲击年龄</div>
            <div class="mini-stat-val">${shockSummary.peakShockAge !== null ? `${shockSummary.peakShockAge}岁` : '无'}</div>
          </div>
        </div>
        <div id="shock-chart-mount"></div>
      </section>
    </div>

    <section class="card" aria-label="Phase 2 扩展契约路线图">
      <div class="section-head" style="margin-bottom:12px;">
        <div>
          <h2 class="section-title">${ICONS.info} Phase 2 预留接口路线图</h2>
          <p class="section-desc">已在 <code>src/engine/types.ts</code> 完成 TypeScript Schema 定义，欢迎开源社区 PR 贡献</p>
        </div>
      </div>
      <div class="roadmap-grid">
        <div class="roadmap-item">
          ${ICONS.mapPin}
          <div>
            <h3>养老地理套利（Geo-Arbitrage）</h3>
            <p>挂载城市生活成本指数、护工工资系数与三甲医疗可达性评分，测算“一线攒钱 + 宜居低成本城市退休”的启动本金缩减量。</p>
          </div>
        </div>
        <div class="roadmap-item">
          ${ICONS.branch}
          <div>
            <h3>情景剧本式理财排雷引擎</h3>
            <p>基于状态机/决策树 Schema 在多轮宏观冲击中对比不同配置思路（防守/宽基再平衡/高波动/非标排雷）的抗风险表现。</p>
          </div>
        </div>
      </div>
    </section>
  `;

  // 挂载 SVG 交互图表
  const fanMount = container.querySelector<HTMLElement>('#fan-chart-mount');
  if (fanMount) {
    renderFanChart(fanMount, {
      trajectories: monteCarloResult.trajectories,
      retirementAge: Math.round(elig.effectiveClaimAge),
      basis,
    });
  }

  const ruinMount = container.querySelector<HTMLElement>('#ruin-chart-mount');
  if (ruinMount) {
    renderRuinChart(ruinMount, {
      bins: monteCarloResult.ruinedAgeDistribution.bins,
      ruinedCount: monteCarloResult.ruinedAgeDistribution.ruinedCount,
      iterations: monteCarloResult.iterations,
      retirementAge: Math.round(elig.effectiveClaimAge),
      maxAge: monteCarloResult.maxAge,
    });
  }

  const shockMount = container.querySelector<HTMLElement>('#shock-chart-mount');
  if (shockMount) {
    renderShockChart(shockMount, {
      timeline: shockSummary.timeline,
      basis,
    });
  }

  container.querySelector('#btn-kpi-formula')?.addEventListener('click', onOpenFormulaDrawer);
}
