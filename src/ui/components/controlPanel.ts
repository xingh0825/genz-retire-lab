import type {
  CareerEventType,
  CareerTimelineEvent,
  HealthHedgeTier,
  MarginalTaxRate,
  MedicalInsuranceType,
  ParentProfile,
  RetirementChoiceMode,
  SandboxInput,
  StatutoryCohort,
} from '../../engine';
import { PILLAR3_PARAMS } from '../../engine';
import { escapeHtml } from '../formatters';
import { ICONS } from '../icons';

export interface ControlPanelCallbacks {
  onChange: (nextInput: SandboxInput, immediate: boolean) => void;
}

const TAX_RATES: readonly MarginalTaxRate[] = PILLAR3_PARAMS.marginalTaxRates;

/**
 * 渲染左侧参数沙盘控制面板（5 个可折叠 <details> 分组），
 * 在增删离散事件或父母档案时保留分组展开状态。
 */
export function renderControlPanel(
  container: HTMLElement,
  input: SandboxInput,
  callbacks: ControlPanelCallbacks,
): void {
  const openIds = new Set<string>();
  container.querySelectorAll<HTMLDetailsElement>('details[data-panel-id][open]').forEach((el) => {
    const id = el.dataset.panelId;
    if (id) openIds.add(id);
  });
  // 首次挂载默认展开第 1 和第 5 分组
  if (container.innerHTML.trim() === '') {
    openIds.add('profile');
    openIds.add('shocks');
  }

  const p = input.pensionInput;
  const pAssump = p.assumptions ?? {};
  const p3 = input.pillar3Input ?? {
    annualContribution: 12_000,
    marginalTaxRate: 0.2 as MarginalTaxRate,
    holdingYears: 30,
    pillar3AnnualReturn: 0.035,
    freeMarketAnnualReturn: 0.05,
    inflationRate: 0.025,
    withdrawalTaxRate: 0.03,
    freeMarketExitTaxRate: 0,
    liquidityPenaltyRate: 0,
  };
  const hs = input.healthShock;
  const ps = input.parentShock;
  const m = input.marketAssumptions;
  const overlay = input.sequenceRiskOverlay ?? {
    enabled: false,
    startOffsetFromRetirement: 0,
    forcedAnnualNominalReturns: [-0.25, -0.2, -0.15],
  };

  const eventsHtml =
    p.careerEvents.length === 0
      ? `<div class="empty-hint">全程连续全职参保，可点击下方按钮插入断缴或灵活就业事件。</div>`
      : p.careerEvents
          .map(
            (evt, idx) => `
        <div class="item-row" data-event-idx="${idx}">
          <div class="item-row-head">
            <span class="item-row-title">${escapeHtml(evt.label ?? `事件 ${idx + 1}`)}</span>
            <button type="button" class="btn btn-danger-ghost" data-remove-event="${idx}" aria-label="删除职业事件 ${idx + 1}">${ICONS.trash}</button>
          </div>
          <div class="field-grid">
            <label class="field full">
              <span class="field-label">事件类型</span>
              <select class="select" data-evt-field="type" data-evt-idx="${idx}">
                <option value="unemployment_gap" ${evt.type === 'unemployment_gap' ? 'selected' : ''}>失业/Gap 断缴</option>
                <option value="flexible_employment" ${evt.type === 'flexible_employment' ? 'selected' : ''}>灵活就业 (20%自费)</option>
                <option value="salary_change" ${evt.type === 'salary_change' ? 'selected' : ''}>薪资/基数调整</option>
              </select>
            </label>
            <label class="field">
              <span class="field-label">起始年龄</span>
              <input class="input mono-num" type="number" min="18" max="70" value="${evt.startAge}" data-evt-field="startAge" data-evt-idx="${idx}" />
            </label>
            <label class="field">
              <span class="field-label">持续年数</span>
              <input class="input mono-num" type="number" min="1" max="35" value="${evt.durationYears}" data-evt-field="durationYears" data-evt-idx="${idx}" />
            </label>
            ${
              evt.type !== 'unemployment_gap'
                ? `<label class="field">
                    <span class="field-label">缴费基数指数</span>
                    <input class="input mono-num" type="number" step="0.1" min="0.6" max="3.0" value="${evt.contributionIndex ?? 0.6}" data-evt-field="contributionIndex" data-evt-idx="${idx}" />
                  </label>
                  <label class="field">
                    <span class="field-label">收入乘数</span>
                    <input class="input mono-num" type="number" step="0.05" min="0" max="3.0" value="${evt.incomeMultiplier ?? (evt.type === 'flexible_employment' ? 0.7 : 1)}" data-evt-field="incomeMultiplier" data-evt-idx="${idx}" />
                  </label>`
                : ''
            }
          </div>
        </div>`,
          )
          .join('');

  const parentsHtml =
    ps.parents.length === 0
      ? `<div class="empty-hint">暂未录入父母档案，开启上方开关并添加后可测试中年挤出效应。</div>`
      : ps.parents
          .map(
            (par, idx) => `
        <div class="item-row" data-parent-idx="${idx}">
          <div class="item-row-head">
            <span class="item-row-title">${escapeHtml(par.label)}</span>
            <button type="button" class="btn btn-danger-ghost" data-remove-parent="${idx}" aria-label="删除父母档案 ${escapeHtml(par.label)}">${ICONS.trash}</button>
          </div>
          <div class="field-grid">
            <label class="field">
              <span class="field-label">当前年龄</span>
              <input class="input mono-num" type="number" min="40" max="95" value="${par.currentAge}" data-par-field="currentAge" data-par-idx="${idx}" />
            </label>
            <label class="field">
              <span class="field-label">医保类型</span>
              <select class="select" data-par-field="medicalInsuranceType" data-par-idx="${idx}">
                <option value="employee" ${par.medicalInsuranceType === 'employee' ? 'selected' : ''}>职工医保 (约78%)</option>
                <option value="resident" ${par.medicalInsuranceType === 'resident' ? 'selected' : ''}>居民医保 (约55%)</option>
                <option value="none" ${par.medicalInsuranceType === 'none' ? 'selected' : ''}>无医保 (0%)</option>
              </select>
            </label>
            <label class="field">
              <span class="field-label">养老金自给率 (%)</span>
              <input class="input mono-num" type="number" min="0" max="100" step="5" value="${Math.round(par.pensionSelfSufficiencyRatio * 100)}" data-par-field="pensionSelfSufficiencyRatio" data-par-idx="${idx}" />
            </label>
            <label class="field">
              <span class="field-label">分摊子女数</span>
              <input class="input mono-num" type="number" min="1" max="6" value="${par.siblingShareCount}" data-par-field="siblingShareCount" data-par-idx="${idx}" />
            </label>
            <label class="field">
              <span class="field-label">失能护理费 (元/年)</span>
              <input class="input mono-num" type="number" min="0" step="5000" value="${par.annualCareCostReal}" data-par-field="annualCareCostReal" data-par-idx="${idx}" />
            </label>
            <label class="field">
              <span class="field-label">大病总费用 (元)</span>
              <input class="input mono-num" type="number" min="0" step="10000" value="${par.majorMedicalGrossCostReal}" data-par-field="majorMedicalGrossCostReal" data-par-idx="${idx}" />
            </label>
            <label class="field full switch-row" style="padding:2px 0;">
              <span class="switch-label">配置商业医疗/防癌险（自付减半）</span>
              <input class="checkbox" type="checkbox" ${par.hasCommercialInsurance ? 'checked' : ''} data-par-field="hasCommercialInsurance" data-par-idx="${idx}" />
            </label>
          </div>
        </div>`,
          )
          .join('');

  container.innerHTML = `
    <details class="panel-details" data-panel-id="profile" ${openIds.has('profile') ? 'open' : ''}>
      <summary class="panel-summary">
        <span class="panel-summary-title">${ICONS.sliders} 个人档案与财务基线</span>
        <span class="panel-summary-meta">${p.currentAge}岁</span>
      </summary>
      <div class="panel-body">
        <div class="field-grid">
          <label class="field">
            <span class="field-label">出生年份</span>
            <input class="input mono-num" type="number" min="1960" max="2010" value="${p.birthYear}" data-path="pensionInput.birthYear" />
          </label>
          <label class="field">
            <span class="field-label">出生月份</span>
            <input class="input mono-num" type="number" min="1" max="12" value="${p.birthMonth}" data-path="pensionInput.birthMonth" />
          </label>
          <label class="field">
            <span class="field-label">当前周岁</span>
            <input class="input mono-num" type="number" min="18" max="68" value="${p.currentAge}" data-path="pensionInput.currentAge" />
          </label>
          <label class="field">
            <span class="field-label">模拟终点寿命</span>
            <input class="input mono-num" type="number" min="75" max="105" value="${input.maxAge ?? 95}" data-path="maxAge" />
          </label>
          <label class="field full">
            <span class="field-label">法定退休队列（2025新政）</span>
            <select class="select" data-path="pensionInput.cohort">
              <option value="male" ${p.cohort === 'male' ? 'selected' : ''}>男职工（原60 → 渐进至63）</option>
              <option value="female_55" ${p.cohort === 'female_55' ? 'selected' : ''}>女管理/专技岗（原55 → 渐进至58）</option>
              <option value="female_50" ${p.cohort === 'female_50' ? 'selected' : ''}>女生产/工勤岗（原50 → 渐进至55）</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">弹性退休选择</span>
            <select class="select" data-path="pensionInput.retirementChoice.mode">
              <option value="statutory" ${p.retirementChoice.mode === 'statutory' ? 'selected' : ''}>按新法定年龄</option>
              <option value="flexible_early" ${p.retirementChoice.mode === 'flexible_early' ? 'selected' : ''}>弹性提前退休</option>
              <option value="flexible_delay" ${p.retirementChoice.mode === 'flexible_delay' ? 'selected' : ''}>弹性延迟退休</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">弹性月数 (0–36)</span>
            <input class="input mono-num" type="number" min="0" max="36" value="${p.retirementChoice.offsetMonths ?? 0}" data-path="pensionInput.retirementChoice.offsetMonths" ${p.retirementChoice.mode === 'statutory' ? 'disabled' : ''} />
          </label>
          <label class="field">
            <span class="field-label">已缴年限 (年)</span>
            <input class="input mono-num" type="number" min="0" max="45" step="0.5" value="${p.pastContributionYears}" data-path="pensionInput.pastContributionYears" />
          </label>
          <label class="field">
            <span class="field-label">当地社平月工资</span>
            <input class="input mono-num" type="number" min="3000" max="25000" step="500" value="${p.localSocialAvgMonthlyWage}" data-path="pensionInput.localSocialAvgMonthlyWage" />
          </label>
          <label class="field">
            <span class="field-label">个人账户现存额</span>
            <input class="input mono-num" type="number" min="0" step="5000" value="${p.currentPersonalAccountBalance}" data-path="pensionInput.currentPersonalAccountBalance" />
          </label>
          <label class="field">
            <span class="field-label">在职缴费指数</span>
            <input class="input mono-num" type="number" min="0.6" max="3.0" step="0.1" value="${p.defaultContributionIndex}" data-path="pensionInput.defaultContributionIndex" />
          </label>
          <label class="field">
            <span class="field-label">当前流动资产 (元)</span>
            <input class="input mono-num" type="number" min="0" step="10000" value="${input.initialLiquidAssets}" data-path="initialLiquidAssets" />
          </label>
          <label class="field">
            <span class="field-label">税后年收入 (现值)</span>
            <input class="input mono-num" type="number" min="0" step="5000" value="${input.annualPostTaxIncomeReal}" data-path="annualPostTaxIncomeReal" />
          </label>
          <label class="field">
            <span class="field-label">在职年支出 (现值)</span>
            <input class="input mono-num" type="number" min="0" step="5000" value="${input.workingAnnualExpenseReal}" data-path="workingAnnualExpenseReal" />
          </label>
          <label class="field">
            <span class="field-label">退休年支出 (现值)</span>
            <input class="input mono-num" type="number" min="0" step="5000" value="${input.retirementAnnualExpenseReal}" data-path="retirementAnnualExpenseReal" />
          </label>
        </div>
        <span class="field-hint">所有金额均为基准年购买力现值；缴费指数法定区间 0.6–3.0。</span>
      </div>
    </details>

    <details class="panel-details" data-panel-id="career" ${openIds.has('career') ? 'open' : ''}>
      <summary class="panel-summary">
        <span class="panel-summary-title">${ICONS.branch} 非线性职业时间轴</span>
        <span class="panel-summary-meta">${p.careerEvents.length} 项</span>
      </summary>
      <div class="panel-body">
        <div class="item-list">${eventsHtml}</div>
        <button type="button" class="btn btn-sm" id="btn-add-event">${ICONS.plus} 添加职业事件（断缴/灵活就业）</button>
      </div>
    </details>

    <details class="panel-details" data-panel-id="market" ${openIds.has('market') ? 'open' : ''}>
      <summary class="panel-summary">
        <span class="panel-summary-title">${ICONS.trendUp} 市场波动与顺序风险</span>
        <span class="panel-summary-meta">${overlay.enabled ? '熊市叠加' : '随机基准'}</span>
      </summary>
      <div class="panel-body">
        <div class="field-grid">
          <label class="field">
            <span class="field-label">通胀均值 (%)</span>
            <input class="input mono-num" type="number" min="0" max="8" step="0.5" value="${(m.inflationMean * 100).toFixed(1)}" data-pct-path="marketAssumptions.inflationMean" />
          </label>
          <label class="field">
            <span class="field-label">名义收益均值 (%)</span>
            <input class="input mono-num" type="number" min="0" max="12" step="0.5" value="${(m.portfolioNominalReturnMean * 100).toFixed(1)}" data-pct-path="marketAssumptions.portfolioNominalReturnMean" />
          </label>
          <label class="field">
            <span class="field-label">收益波动率 (%)</span>
            <input class="input mono-num" type="number" min="0" max="30" step="1" value="${(m.portfolioNominalReturnStdDev * 100).toFixed(0)}" data-pct-path="marketAssumptions.portfolioNominalReturnStdDev" />
          </label>
          <label class="field">
            <span class="field-label">基础养老金衰减</span>
            <select class="select" data-path="pensionInput.assumptions.basicPensionDecayFactor">
              <option value="1" ${(pAssump.basicPensionDecayFactor ?? 1) === 1 ? 'selected' : ''}>1.0（严格现行公式）</option>
              <option value="0.85" ${(pAssump.basicPensionDecayFactor ?? 1) === 0.85 ? 'selected' : ''}>0.85（中性老龄化压力）</option>
              <option value="0.7" ${(pAssump.basicPensionDecayFactor ?? 1) === 0.7 ? 'selected' : ''}>0.70（深度老龄化压力）</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">个人账户记账利率(%)</span>
            <input class="input mono-num" type="number" min="0.5" max="8" step="0.5" value="${((pAssump.accountInterestRateNominal ?? 0.025) * 100).toFixed(1)}" data-pct-path="pensionInput.assumptions.accountInterestRateNominal" />
          </label>
          <label class="field">
            <span class="field-label">模拟次数</span>
            <select class="select mono-num" data-path="iterations">
              <option value="500" ${(input.iterations ?? 1000) === 500 ? 'selected' : ''}>500 次</option>
              <option value="1000" ${(input.iterations ?? 1000) === 1000 ? 'selected' : ''}>1,000 次</option>
              <option value="2000" ${(input.iterations ?? 1000) === 2000 ? 'selected' : ''}>2,000 次</option>
            </select>
          </label>
          <label class="field full">
            <span class="field-label">可复现随机种子 (Seed)</span>
            <input class="input mono-num" type="number" min="1" step="1" value="${input.seed ?? 20260101}" data-path="seed" />
          </label>
        </div>
        <div class="switch-row">
          <div>
            <div class="switch-label">叠加退休窗口连续熊市 (SoRR)</div>
            <div class="switch-sub">强制退休首 3 年名义收益 -25% / -20% / -15%</div>
          </div>
          <input class="checkbox" type="checkbox" id="toggle-sorr" ${overlay.enabled ? 'checked' : ''} />
        </div>
      </div>
    </details>

    <details class="panel-details" data-panel-id="pillar3" ${openIds.has('pillar3') ? 'open' : ''}>
      <summary class="panel-summary">
        <span class="panel-summary-title">${ICONS.lock} 第三支柱（个人养老金）</span>
        <span class="panel-summary-meta">${(p3.marginalTaxRate * 100).toFixed(0)}%税率</span>
      </summary>
      <div class="panel-body">
        <div class="field-grid">
          <label class="field">
            <span class="field-label">年缴存额 (上限1.2万)</span>
            <input class="input mono-num" type="number" min="0" max="20000" step="1000" value="${p3.annualContribution}" data-p3-field="annualContribution" />
          </label>
          <label class="field">
            <span class="field-label">边际个税税率</span>
            <select class="select mono-num" data-p3-field="marginalTaxRate">
              ${TAX_RATES.map((r) => `<option value="${r}" ${p3.marginalTaxRate === r ? 'selected' : ''}>${(r * 100).toFixed(0)}%</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span class="field-label">持有年限 (年)</span>
            <input class="input mono-num" type="number" min="1" max="45" value="${p3.holdingYears}" data-p3-field="holdingYears" />
          </label>
          <label class="field">
            <span class="field-label">流动性折价 (%/年)</span>
            <input class="input mono-num" type="number" min="0" max="3" step="0.2" value="${((p3.liquidityPenaltyRate ?? 0) * 100).toFixed(1)}" data-p3-pct="liquidityPenaltyRate" />
          </label>
          <label class="field">
            <span class="field-label">账户预期收益 (%)</span>
            <input class="input mono-num" type="number" min="0" max="12" step="0.5" value="${(p3.pillar3AnnualReturn * 100).toFixed(1)}" data-p3-pct="pillar3AnnualReturn" />
          </label>
          <label class="field">
            <span class="field-label">场外定投收益 (%)</span>
            <input class="input mono-num" type="number" min="0" max="12" step="0.5" value="${(p3.freeMarketAnnualReturn * 100).toFixed(1)}" data-p3-pct="freeMarketAnnualReturn" />
          </label>
        </div>
      </div>
    </details>

    <details class="panel-details" data-panel-id="shocks" ${openIds.has('shocks') ? 'open' : ''}>
      <summary class="panel-summary">
        <span class="panel-summary-title">${ICONS.heart} 负债端风控卡牌</span>
        <span class="panel-summary-meta">${hs.enabled ? '健康' : '关闭'} / ${ps.enabled ? `${ps.parents.length}位父母` : '无父母'}</span>
      </summary>
      <div class="panel-body">
        <div class="switch-row">
          <div>
            <div class="switch-label">本人失能与护工通胀冲击</div>
            <div class="switch-sub">模拟带病/失能期与独立医疗人力通胀</div>
          </div>
          <input class="checkbox" type="checkbox" id="toggle-health-shock" ${hs.enabled ? 'checked' : ''} />
        </div>
        ${
          hs.enabled
            ? `<div class="field-grid">
                <label class="field">
                  <span class="field-label">护工通胀率 (%)</span>
                  <input class="input mono-num" type="number" min="1" max="10" step="0.5" value="${(hs.careInflationRate * 100).toFixed(1)}" data-pct-path="healthShock.careInflationRate" />
                </label>
                <label class="field">
                  <span class="field-label">失能起始年龄</span>
                  <input class="input mono-num" type="number" min="60" max="90" value="${hs.disabilityStartAge}" data-path="healthShock.disabilityStartAge" />
                </label>
                <label class="field full">
                  <span class="field-label">医疗保障对冲档位</span>
                  <select class="select" data-path="healthShock.hedges.medicalInsuranceTier">
                    <option value="none" ${hs.hedges.medicalInsuranceTier === 'none' ? 'selected' : ''}>无商业补充（全额承担基本医保外自付）</option>
                    <option value="huiminbao" ${hs.hedges.medicalInsuranceTier === 'huiminbao' ? 'selected' : ''}>惠民保（压降约45%大病自付）</option>
                    <option value="million_medical" ${hs.hedges.medicalInsuranceTier === 'million_medical' ? 'selected' : ''}>百万医疗险（压降约80%大病自付）</option>
                  </select>
                </label>
                <label class="field full">
                  <span class="field-label">健康习惯推迟失能 <span class="field-value">${hs.hedges.healthHabitDelayYears} 年</span></span>
                  <input class="range" type="range" min="0" max="6" step="1" value="${hs.hedges.healthHabitDelayYears}" data-path="healthShock.hedges.healthHabitDelayYears" />
                </label>
                <label class="field full switch-row" style="padding:2px 0;">
                  <span class="switch-label">配置长护险/护理保障（覆盖40%护工费）</span>
                  <input class="checkbox" type="checkbox" id="toggle-ltc-hedge" ${hs.hedges.hasLongTermCareHedge ? 'checked' : ''} />
                </label>
              </div>`
            : ''
        }
        <hr style="border:0;border-top:1px solid var(--border);margin:4px 0;" />
        <div class="switch-row">
          <div>
            <div class="switch-label">父母养老冲击波</div>
            <div class="switch-sub">叠加中年阶段父母补贴、医疗与失能照护</div>
          </div>
          <input class="checkbox" type="checkbox" id="toggle-parent-shock" ${ps.enabled ? 'checked' : ''} />
        </div>
        <div class="item-list">${parentsHtml}</div>
        <button type="button" class="btn btn-sm" id="btn-add-parent">${ICONS.plus} 添加父母档案</button>
      </div>
    </details>
  `;

  // 工具方法：按路径写回浅拷贝对象
  const cloneAndUpdate = (mutator: (draft: SandboxInput) => void, immediate: boolean) => {
    const draft = JSON.parse(JSON.stringify(input)) as SandboxInput;
    mutator(draft);
    callbacks.onChange(draft, immediate);
  };

  const setByPath = (obj: Record<string, unknown>, path: string, value: unknown) => {
    const parts = path.split('.');
    let cursor: Record<string, unknown> = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!cursor[key] || typeof cursor[key] !== 'object') {
        cursor[key] = {};
      }
      cursor = cursor[key] as Record<string, unknown>;
    }
    cursor[parts[parts.length - 1]] = value;
  };

  // 普通数值/下拉输入
  container.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-path]').forEach((el) => {
    const path = el.dataset.path!;
    const isSelect = el.tagName === 'SELECT';
    el.addEventListener(isSelect ? 'change' : 'input', () => {
      const raw = el.value;
      const isStringPath =
        path === 'pensionInput.cohort' ||
        path === 'pensionInput.retirementChoice.mode' ||
        path === 'healthShock.hedges.medicalInsuranceTier';

      if (isStringPath) {
        cloneAndUpdate((draft) => {
          setByPath(draft as unknown as Record<string, unknown>, path, raw as StatutoryCohort | RetirementChoiceMode | HealthHedgeTier);
        }, true);
        return;
      }

      const num = Number(raw);
      if (!Number.isFinite(num)) {
        el.setAttribute('aria-invalid', 'true');
        return;
      }
      el.removeAttribute('aria-invalid');
      cloneAndUpdate((draft) => {
        setByPath(draft as unknown as Record<string, unknown>, path, num);
        if (path === 'marketAssumptions.inflationMean') {
          draft.pensionInput.assumptions = {
            ...draft.pensionInput.assumptions,
            cpiRate: num,
          };
          if (draft.pillar3Input) draft.pillar3Input.inflationRate = num;
        }
      }, isSelect);
    });
  });

  // 百分比数值输入（界面显示 %，写入小数）
  container.querySelectorAll<HTMLInputElement>('[data-pct-path]').forEach((el) => {
    const path = el.dataset.pctPath!;
    el.addEventListener('input', () => {
      const num = Number(el.value);
      if (!Number.isFinite(num)) {
        el.setAttribute('aria-invalid', 'true');
        return;
      }
      el.removeAttribute('aria-invalid');
      const ratio = num / 100;
      cloneAndUpdate((draft) => {
        setByPath(draft as unknown as Record<string, unknown>, path, ratio);
        if (path === 'marketAssumptions.inflationMean') {
          draft.pensionInput.assumptions = {
            ...draft.pensionInput.assumptions,
            cpiRate: ratio,
          };
          if (draft.pillar3Input) draft.pillar3Input.inflationRate = ratio;
        }
      }, false);
    });
  });

  // 第三支柱字段
  const ensureP3 = (draft: SandboxInput) => {
    if (!draft.pillar3Input) {
      draft.pillar3Input = JSON.parse(JSON.stringify(p3));
    }
    return draft.pillar3Input!;
  };

  container.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-p3-field]').forEach((el) => {
    const field = el.dataset.p3Field!;
    const isSelect = el.tagName === 'SELECT';
    el.addEventListener(isSelect ? 'change' : 'input', () => {
      const num = Number(el.value);
      if (!Number.isFinite(num)) return;
      cloneAndUpdate((draft) => {
        const target = ensureP3(draft);
        if (field === 'annualContribution') target.annualContribution = num;
        else if (field === 'marginalTaxRate') target.marginalTaxRate = num as MarginalTaxRate;
        else if (field === 'holdingYears') target.holdingYears = Math.max(1, num);
      }, isSelect);
    });
  });

  container.querySelectorAll<HTMLInputElement>('[data-p3-pct]').forEach((el) => {
    const field = el.dataset.p3Pct!;
    el.addEventListener('input', () => {
      const num = Number(el.value);
      if (!Number.isFinite(num)) return;
      cloneAndUpdate((draft) => {
        const target = ensureP3(draft);
        const ratio = num / 100;
        if (field === 'pillar3AnnualReturn') target.pillar3AnnualReturn = ratio;
        else if (field === 'freeMarketAnnualReturn') target.freeMarketAnnualReturn = ratio;
        else if (field === 'liquidityPenaltyRate') target.liquidityPenaltyRate = ratio;
      }, false);
    });
  });

  // 开关控件
  container.querySelector<HTMLInputElement>('#toggle-sorr')?.addEventListener('change', (ev) => {
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    cloneAndUpdate((draft) => {
      draft.sequenceRiskOverlay = {
        enabled: checked,
        startOffsetFromRetirement: 0,
        forcedAnnualNominalReturns: [-0.25, -0.2, -0.15],
      };
    }, true);
  });

  container.querySelector<HTMLInputElement>('#toggle-health-shock')?.addEventListener('change', (ev) => {
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    cloneAndUpdate((draft) => {
      draft.healthShock.enabled = checked;
    }, true);
  });

  container.querySelector<HTMLInputElement>('#toggle-ltc-hedge')?.addEventListener('change', (ev) => {
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    cloneAndUpdate((draft) => {
      draft.healthShock.hedges.hasLongTermCareHedge = checked;
    }, true);
  });

  container.querySelector<HTMLInputElement>('#toggle-parent-shock')?.addEventListener('change', (ev) => {
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    cloneAndUpdate((draft) => {
      draft.parentShock.enabled = checked;
      if (checked && draft.parentShock.parents.length === 0) {
        draft.parentShock.parents.push({
          id: `parent-${Date.now()}`,
          label: '父亲',
          currentAge: 58,
          expectedLifespan: 85,
          medicalInsuranceType: 'resident',
          pensionSelfSufficiencyRatio: 0.4,
          monthlyLivingCostReal: 3_000,
          hasCommercialInsurance: false,
          siblingShareCount: 1,
          careStartAge: 78,
          careDurationYears: 5,
          annualCareCostReal: 60_000,
          majorMedicalGrossCostReal: 300_000,
          majorMedicalExpectedAge: 75,
        });
      }
    }, true);
  });

  // 职业事件增删改
  container.querySelector('#btn-add-event')?.addEventListener('click', () => {
    cloneAndUpdate((draft) => {
      const next: CareerTimelineEvent = {
        id: `evt-${Date.now()}`,
        type: 'unemployment_gap',
        startAge: Math.min(55, draft.pensionInput.currentAge + 5),
        durationYears: 2,
        incomeMultiplier: 0,
        label: '阶段性职业空窗期',
      };
      draft.pensionInput.careerEvents.push(next);
    }, true);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-remove-event]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.removeEvent);
      cloneAndUpdate((draft) => {
        draft.pensionInput.careerEvents.splice(idx, 1);
      }, true);
    });
  });

  container.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-evt-field]').forEach((el) => {
    const idx = Number(el.dataset.evtIdx);
    const field = el.dataset.evtField!;
    const isSelect = el.tagName === 'SELECT';
    el.addEventListener(isSelect ? 'change' : 'input', () => {
      cloneAndUpdate((draft) => {
        const evt = draft.pensionInput.careerEvents[idx];
        if (!evt) return;
        if (field === 'type') {
          const nextType = el.value as CareerEventType;
          evt.type = nextType;
          if (nextType === 'unemployment_gap') {
            evt.label = '失业/Gap 断缴空窗';
            evt.incomeMultiplier = 0;
          } else if (nextType === 'flexible_employment') {
            evt.label = '灵活就业';
            evt.contributionIndex = evt.contributionIndex ?? 0.6;
            evt.incomeMultiplier = evt.incomeMultiplier ?? 0.7;
          } else {
            evt.label = '薪资/基数调整';
            evt.contributionIndex = evt.contributionIndex ?? 1.2;
            evt.incomeMultiplier = evt.incomeMultiplier ?? 1.0;
          }
        } else {
          const num = Number(el.value);
          if (!Number.isFinite(num)) return;
          if (field === 'startAge') evt.startAge = num;
          else if (field === 'durationYears') evt.durationYears = Math.max(1, num);
          else if (field === 'contributionIndex') evt.contributionIndex = num;
          else if (field === 'incomeMultiplier') evt.incomeMultiplier = num;
        }
      }, isSelect);
    });
  });

  // 父母档案增删改
  container.querySelector('#btn-add-parent')?.addEventListener('click', () => {
    cloneAndUpdate((draft) => {
      const count = draft.parentShock.parents.length;
      const newParent: ParentProfile = {
        id: `parent-${Date.now()}`,
        label: count === 0 ? '父亲' : count === 1 ? '母亲' : `长辈 ${count + 1}`,
        currentAge: Math.min(75, draft.pensionInput.currentAge + 28),
        expectedLifespan: 86,
        medicalInsuranceType: 'resident',
        pensionSelfSufficiencyRatio: 0.35,
        monthlyLivingCostReal: 3_000,
        hasCommercialInsurance: false,
        siblingShareCount: 1,
        careStartAge: 78,
        careDurationYears: 5,
        annualCareCostReal: 60_000,
        majorMedicalGrossCostReal: 300_000,
        majorMedicalExpectedAge: 76,
      };
      draft.parentShock.enabled = true;
      draft.parentShock.parents.push(newParent);
    }, true);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-remove-parent]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.removeParent);
      cloneAndUpdate((draft) => {
        draft.parentShock.parents.splice(idx, 1);
      }, true);
    });
  });

  container.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-par-field]').forEach((el) => {
    const idx = Number(el.dataset.parIdx);
    const field = el.dataset.parField!;
    const isCheckbox = el.getAttribute('type') === 'checkbox';
    const isSelect = el.tagName === 'SELECT';
    el.addEventListener(isCheckbox || isSelect ? 'change' : 'input', () => {
      cloneAndUpdate((draft) => {
        const par = draft.parentShock.parents[idx];
        if (!par) return;
        if (field === 'hasCommercialInsurance') {
          par.hasCommercialInsurance = (el as HTMLInputElement).checked;
        } else if (field === 'medicalInsuranceType') {
          par.medicalInsuranceType = el.value as MedicalInsuranceType;
        } else {
          const num = Number(el.value);
          if (!Number.isFinite(num)) return;
          if (field === 'currentAge') par.currentAge = num;
          else if (field === 'pensionSelfSufficiencyRatio')
            par.pensionSelfSufficiencyRatio = Math.max(0, Math.min(1, num / 100));
          else if (field === 'siblingShareCount') par.siblingShareCount = Math.max(1, num);
          else if (field === 'annualCareCostReal') par.annualCareCostReal = Math.max(0, num);
          else if (field === 'majorMedicalGrossCostReal')
            par.majorMedicalGrossCostReal = Math.max(0, num);
        }
      }, isCheckbox || isSelect);
    });
  });
}
