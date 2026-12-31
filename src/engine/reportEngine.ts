import { runMonteCarlo } from './monteCarloEngine';
import { calculatePension } from './pensionEngine';
import {
  MACRO_AND_SHOCK_DEFAULTS,
  SENSITIVITY_LEVER_STEPS,
  SURVIVAL_GRADE_RULES,
} from './policyParams';
import { simulateShockSchedule } from './shockEngine';
import type {
  FormulaAuditEntry,
  MonteCarloResult,
  PensionResult,
  RetirementChoiceMode,
  RiskAttributionItem,
  SandboxInput,
  SensitivityLeverResult,
  SurvivalGrade,
  SurvivalReportResult,
} from './types';
import { createAuditEntry } from './utils/formulaAudit';
import { round2 } from './utils/money';

export interface GradeClassification {
  grade: SurvivalGrade;
  label: string;
  rationale: string;
}

/**
 * 严格按 SURVIVAL_GRADE_RULES 规则表判定养老生存评级
 */
export function classifySurvivalGrade(
  headlineSurvivalProb: number,
  p10TerminalWealthReal: number,
): GradeClassification {
  for (const rule of SURVIVAL_GRADE_RULES) {
    const meetsProb = headlineSurvivalProb >= rule.minSurvivalProb;
    const meetsP10 = !rule.requirePositiveP10 || p10TerminalWealthReal > 0;
    if (meetsProb && meetsP10) {
      const rationale = rule.requirePositiveP10
        ? `资金存活率 ${(headlineSurvivalProb * 100).toFixed(1)}%（≥ ${(rule.minSurvivalProb * 100).toFixed(0)}%）且悲观分位 P10 终值为正，满足最高安全垫标准。`
        : `资金存活率 ${(headlineSurvivalProb * 100).toFixed(1)}%（门槛 ≥ ${(rule.minSurvivalProb * 100).toFixed(0)}%），对应评级 ${rule.grade}。`;
      return {
        grade: rule.grade,
        label: rule.label,
        rationale,
      };
    }
  }
  const fallback = SURVIVAL_GRADE_RULES[SURVIVAL_GRADE_RULES.length - 1];
  return {
    grade: fallback.grade,
    label: fallback.label,
    rationale: `资金存活率 ${(headlineSurvivalProb * 100).toFixed(1)}%，低于各安全阈值。`,
  };
}

function runCounterfactualMc(
  sandboxInput: SandboxInput,
  pensionResult: PensionResult,
  overrides: {
    healthShock?: SandboxInput['healthShock'];
    parentShock?: SandboxInput['parentShock'];
    marketAssumptions?: SandboxInput['marketAssumptions'];
    sequenceRiskOverlay?: SandboxInput['sequenceRiskOverlay'];
    workingAnnualExpenseReal?: number;
    retirementAge?: number;
  },
): MonteCarloResult {
  const maxAge = sandboxInput.maxAge ?? MACRO_AND_SHOCK_DEFAULTS.defaultMaxAge;
  const iterations = sandboxInput.iterations ?? MACRO_AND_SHOCK_DEFAULTS.defaultIterations;
  const seed = sandboxInput.seed ?? MACRO_AND_SHOCK_DEFAULTS.defaultSeed;

  return runMonteCarlo({
    baseYear: sandboxInput.pensionInput.baseYear,
    currentAge: sandboxInput.pensionInput.currentAge,
    retirementAge: overrides.retirementAge ?? Math.round(pensionResult.eligibility.effectiveClaimAge),
    maxAge,
    iterations,
    seed,
    initialLiquidAssets: sandboxInput.initialLiquidAssets,
    annualPostTaxIncomeReal: sandboxInput.annualPostTaxIncomeReal,
    incomeRealGrowthRate: sandboxInput.incomeRealGrowthRate,
    workingAnnualExpenseReal:
      overrides.workingAnnualExpenseReal ?? sandboxInput.workingAnnualExpenseReal,
    retirementAnnualExpenseReal: sandboxInput.retirementAnnualExpenseReal,
    marketAssumptions: overrides.marketAssumptions ?? sandboxInput.marketAssumptions,
    pensionResult,
    pillar3Input: sandboxInput.pillar3Input,
    healthShock: overrides.healthShock ?? sandboxInput.healthShock,
    parentShock: overrides.parentShock ?? sandboxInput.parentShock,
    sequenceRiskOverlay:
      'sequenceRiskOverlay' in overrides
        ? overrides.sequenceRiskOverlay
        : sandboxInput.sequenceRiskOverlay,
    geoArbitrage: sandboxInput.geoArbitrage,
  });
}

function findPeakParentShockAge(sandboxInput: SandboxInput, maxAge: number): number | null {
  if (!sandboxInput.parentShock.enabled || sandboxInput.parentShock.parents.length === 0) {
    return null;
  }
  const schedule = simulateShockSchedule({
    baseYear: sandboxInput.pensionInput.baseYear,
    currentAge: sandboxInput.pensionInput.currentAge,
    maxAge,
    cpiMean: sandboxInput.marketAssumptions.inflationMean,
    healthShock: { ...sandboxInput.healthShock, enabled: false },
    parentShock: sandboxInput.parentShock,
  });
  return schedule.peakShockAge;
}

/**
 * 模块 5：诊断与“养老生存战力报告”生成器
 *
 * 所有消融测试与破局杠杆测试均严格复用基准随机种子（CRN），消除采样噪声。
 */
export function generateSurvivalReport(
  sandboxInput: SandboxInput,
  basePension: PensionResult,
  baseMc: MonteCarloResult,
): SurvivalReportResult {
  const maxAge = sandboxInput.maxAge ?? MACRO_AND_SHOCK_DEFAULTS.defaultMaxAge;
  const headlineSurvivalProb = baseMc.survivalProbabilities.targetMaxAge;
  const baseP50Real = baseMc.terminalWealth.real.p50;
  const baseP10Real = baseMc.terminalWealth.real.p10;
  const baseRetAge = Math.round(basePension.eligibility.effectiveClaimAge);

  const gradeInfo = classifySurvivalGrade(headlineSurvivalProb, baseP10Real);

  // 1) 6 项风险因子 CRN 消融测试
  const riskAttributions: RiskAttributionItem[] = [];

  // (a) 护工与医疗超额通胀
  const ablateCareInflationMc = runCounterfactualMc(sandboxInput, basePension, {
    healthShock: {
      ...sandboxInput.healthShock,
      careInflationRate: sandboxInput.marketAssumptions.inflationMean,
    },
    parentShock: {
      ...sandboxInput.parentShock,
      careInflationRate: sandboxInput.marketAssumptions.inflationMean,
    },
  });
  const effectiveDisabilityAge =
    sandboxInput.healthShock.disabilityStartAge +
    Math.max(0, sandboxInput.healthShock.hedges.healthHabitDelayYears);
  riskAttributions.push({
    factorId: 'care_inflation',
    label: '护工与医疗人力超额通胀',
    survivalGainWhenAblated:
      ablateCareInflationMc.survivalProbabilities.targetMaxAge - headlineSurvivalProb,
    p50TerminalWealthGainReal: ablateCareInflationMc.terminalWealth.real.p50 - baseP50Real,
    criticalAge: sandboxInput.healthShock.enabled ? effectiveDisabilityAge : null,
    explanation: `将护工医疗通胀从 ${(sandboxInput.healthShock.careInflationRate * 100).toFixed(1)}% 降至普通 CPI ${(sandboxInput.marketAssumptions.inflationMean * 100).toFixed(1)}% 后评估长尾侵蚀。`,
  });

  // (b) 本人健康失能与大病冲击
  const ablateHealthMc = runCounterfactualMc(sandboxInput, basePension, {
    healthShock: { ...sandboxInput.healthShock, enabled: false },
  });
  riskAttributions.push({
    factorId: 'health_disability_shock',
    label: '本人健康失能与大病冲击',
    survivalGainWhenAblated:
      ablateHealthMc.survivalProbabilities.targetMaxAge - headlineSurvivalProb,
    p50TerminalWealthGainReal: ablateHealthMc.terminalWealth.real.p50 - baseP50Real,
    criticalAge: sandboxInput.healthShock.enabled
      ? (baseMc.ruinedAgeDistribution.earliestRuinedAge !== null &&
        baseMc.ruinedAgeDistribution.earliestRuinedAge < effectiveDisabilityAge
          ? baseMc.ruinedAgeDistribution.earliestRuinedAge
          : effectiveDisabilityAge)
      : null,
    explanation: '移除本人失能护工、慢性自付医疗与大病冲击后的生存率与终值回升幅度。',
  });

  // (c) 父母养老冲击波
  const ablateParentMc = runCounterfactualMc(sandboxInput, basePension, {
    parentShock: { ...sandboxInput.parentShock, enabled: false },
  });
  const peakParentAge = findPeakParentShockAge(sandboxInput, maxAge);
  riskAttributions.push({
    factorId: 'parent_shock',
    label: '父母养老与医疗冲击波',
    survivalGainWhenAblated:
      ablateParentMc.survivalProbabilities.targetMaxAge - headlineSurvivalProb,
    p50TerminalWealthGainReal: ablateParentMc.terminalWealth.real.p50 - baseP50Real,
    criticalAge: peakParentAge,
    explanation: '移除中年阶段父母生活补贴、失能照护与重大医疗支出对复利积累期的挤出效应。',
  });

  // (d) 职业断缴与灵活就业波动
  const hasCareerEvents = sandboxInput.pensionInput.careerEvents.length > 0;
  let careerGain = 0;
  let careerP50Gain = 0;
  let careerCriticalAge: number | null = null;
  if (hasCareerEvents) {
    const cleanPension = calculatePension({
      ...sandboxInput.pensionInput,
      careerEvents: [],
    });
    const ablateCareerMc = runCounterfactualMc(sandboxInput, cleanPension, {
      retirementAge: Math.round(cleanPension.eligibility.effectiveClaimAge),
    });
    careerGain = ablateCareerMc.survivalProbabilities.targetMaxAge - headlineSurvivalProb;
    careerP50Gain = ablateCareerMc.terminalWealth.real.p50 - baseP50Real;
    const disruptive = sandboxInput.pensionInput.careerEvents.filter(
      (e) => e.type === 'unemployment_gap' || e.type === 'flexible_employment',
    );
    if (disruptive.length > 0) {
      careerCriticalAge = Math.min(...disruptive.map((e) => e.startAge));
    } else {
      careerCriticalAge = Math.min(...sandboxInput.pensionInput.careerEvents.map((e) => e.startAge));
    }
  }
  riskAttributions.push({
    factorId: 'career_disruption',
    label: '职业断缴与收入波动路径',
    survivalGainWhenAblated: careerGain,
    p50TerminalWealthGainReal: careerP50Gain,
    criticalAge: careerCriticalAge,
    explanation: '假设全程连续全职参保且无断缴/降薪事件时的存活率差异。',
  });

  // (e) 收益率波动与顺序风险（SoRR）
  const ablateSorrMc = runCounterfactualMc(sandboxInput, basePension, {
    marketAssumptions: {
      ...sandboxInput.marketAssumptions,
      portfolioNominalReturnStdDev: 0,
    },
    sequenceRiskOverlay: undefined,
  });
  riskAttributions.push({
    factorId: 'sequence_risk_volatility',
    label: '市场波动与退休顺序风险',
    survivalGainWhenAblated:
      ablateSorrMc.survivalProbabilities.targetMaxAge - headlineSurvivalProb,
    p50TerminalWealthGainReal: ablateSorrMc.terminalWealth.real.p50 - baseP50Real,
    criticalAge:
      baseRetAge + (sandboxInput.sequenceRiskOverlay?.enabled
        ? sandboxInput.sequenceRiskOverlay.startOffsetFromRetirement
        : 0),
    explanation: '消除资产组合波动率与退休窗口强制熊市冲击后的防线稳健度变化。',
  });

  // (f) 基础养老金替代率衰减
  const currentDecay = sandboxInput.pensionInput.assumptions?.basicPensionDecayFactor ?? 1.0;
  let decayGain = 0;
  let decayP50Gain = 0;
  if (currentDecay < 1.0) {
    const noDecayPension = calculatePension({
      ...sandboxInput.pensionInput,
      assumptions: {
        ...sandboxInput.pensionInput.assumptions,
        basicPensionDecayFactor: 1.0,
      },
    });
    const ablateDecayMc = runCounterfactualMc(sandboxInput, noDecayPension, {
      retirementAge: Math.round(noDecayPension.eligibility.effectiveClaimAge),
    });
    decayGain = ablateDecayMc.survivalProbabilities.targetMaxAge - headlineSurvivalProb;
    decayP50Gain = ablateDecayMc.terminalWealth.real.p50 - baseP50Real;
  }
  riskAttributions.push({
    factorId: 'pension_decay',
    label: '基础养老金替代率衰减压力',
    survivalGainWhenAblated: decayGain,
    p50TerminalWealthGainReal: decayP50Gain,
    criticalAge: currentDecay < 1.0 ? baseRetAge : null,
    explanation: '将统筹基础养老金衰减系数恢复至 1.0（严格现行法定公式）后的改善幅度。',
  });

  riskAttributions.sort((a, b) => {
    if (Math.abs(b.survivalGainWhenAblated - a.survivalGainWhenAblated) > 1e-9) {
      return b.survivalGainWhenAblated - a.survivalGainWhenAblated;
    }
    return b.p50TerminalWealthGainReal - a.p50TerminalWealthGainReal;
  });

  const topRiskTrigger =
    riskAttributions.length > 0 &&
    (riskAttributions[0].survivalGainWhenAblated > 0 ||
      riskAttributions[0].p50TerminalWealthGainReal > 0)
      ? riskAttributions[0]
      : null;

  // 2) 4 项破局杠杆边际敏感度测试（CRN 同种子）
  const allLevers: SensitivityLeverResult[] = [];

  // 杠杆 1：延后退休 2 年（24 个月，受法定弹性延迟 36 个月上限约束）
  const mode: RetirementChoiceMode = sandboxInput.pensionInput.retirementChoice.mode;
  const rawOffset = Math.max(0, Math.round(sandboxInput.pensionInput.retirementChoice.offsetMonths ?? 0));
  const signedOffset =
    mode === 'flexible_early' ? -rawOffset : mode === 'flexible_delay' ? rawOffset : 0;
  const delayApplicable = signedOffset < 36;
  let delayNewSurvival = headlineSurvivalProb;
  let delayP50Delta = 0;
  if (delayApplicable) {
    const nextSigned = Math.min(36, signedOffset + SENSITIVITY_LEVER_STEPS.delayRetirementYears * 12);
    const nextChoice: SandboxInput['pensionInput']['retirementChoice'] =
      nextSigned > 0
        ? { mode: 'flexible_delay', offsetMonths: nextSigned }
        : nextSigned === 0
          ? { mode: 'statutory', offsetMonths: 0 }
          : { mode: 'flexible_early', offsetMonths: Math.abs(nextSigned) };
    const delayedPension = calculatePension({
      ...sandboxInput.pensionInput,
      retirementChoice: nextChoice,
    });
    const delayedMc = runCounterfactualMc(sandboxInput, delayedPension, {
      retirementAge: Math.round(delayedPension.eligibility.effectiveClaimAge),
    });
    delayNewSurvival = delayedMc.survivalProbabilities.targetMaxAge;
    delayP50Delta = delayedMc.terminalWealth.real.p50 - baseP50Real;
  }
  allLevers.push({
    leverId: 'delay_retirement_2y',
    label: '延后退休 2 年',
    description: '延长复利积累与社保缴费窗口，同时缩短退休提取期并降低个人账户计发月数。',
    baselineSurvivalProb: headlineSurvivalProb,
    newSurvivalProb: delayNewSurvival,
    survivalProbabilityDelta: delayNewSurvival - headlineSurvivalProb,
    p50TerminalWealthDeltaReal: delayP50Delta,
    applicable: delayApplicable,
  });

  // 杠杆 2：提高储蓄率 5%（等额压缩在职期非必要消费）
  const savingsIncrement =
    sandboxInput.annualPostTaxIncomeReal * SENSITIVITY_LEVER_STEPS.savingsRateIncreaseOfIncome;
  const savingsApplicable = sandboxInput.workingAnnualExpenseReal > 0 && savingsIncrement > 0;
  let savingsNewSurvival = headlineSurvivalProb;
  let savingsP50Delta = 0;
  if (savingsApplicable) {
    const nextWorkingExpense = Math.max(0, sandboxInput.workingAnnualExpenseReal - savingsIncrement);
    const savingsMc = runCounterfactualMc(sandboxInput, basePension, {
      workingAnnualExpenseReal: nextWorkingExpense,
    });
    savingsNewSurvival = savingsMc.survivalProbabilities.targetMaxAge;
    savingsP50Delta = savingsMc.terminalWealth.real.p50 - baseP50Real;
  }
  allLevers.push({
    leverId: 'increase_savings_5pct',
    label: '提高储蓄率 5%',
    description: `在职期间每年额外沉淀约 ${Math.round(savingsIncrement).toLocaleString()} 元（现值），强化复利本金底座。`,
    baselineSurvivalProb: headlineSurvivalProb,
    newSurvivalProb: savingsNewSurvival,
    survivalProbabilityDelta: savingsNewSurvival - headlineSurvivalProb,
    p50TerminalWealthDeltaReal: savingsP50Delta,
    applicable: savingsApplicable,
  });

  // 杠杆 3：补齐大病与护理对冲 + 健康习惯推迟失能 2 年
  const currentHedges = sandboxInput.healthShock.hedges;
  const targetDelay = Math.max(
    currentHedges.healthHabitDelayYears,
    SENSITIVITY_LEVER_STEPS.healthHedgeHabitDelayYears,
  );
  const hedgeApplicable =
    sandboxInput.healthShock.enabled &&
    (currentHedges.medicalInsuranceTier !== 'million_medical' ||
      !currentHedges.hasLongTermCareHedge ||
      currentHedges.healthHabitDelayYears < SENSITIVITY_LEVER_STEPS.healthHedgeHabitDelayYears);
  let hedgeNewSurvival = headlineSurvivalProb;
  let hedgeP50Delta = 0;
  if (hedgeApplicable) {
    const hedgeMc = runCounterfactualMc(sandboxInput, basePension, {
      healthShock: {
        ...sandboxInput.healthShock,
        hedges: {
          medicalInsuranceTier: 'million_medical',
          hasLongTermCareHedge: true,
          healthHabitDelayYears: targetDelay,
        },
      },
    });
    hedgeNewSurvival = hedgeMc.survivalProbabilities.targetMaxAge;
    hedgeP50Delta = hedgeMc.terminalWealth.real.p50 - baseP50Real;
  }
  allLevers.push({
    leverId: 'enable_health_hedge',
    label: '补齐医疗与长护对冲（并推迟失能 2 年）',
    description: '模拟配置百万医疗险、长期护理保障及健康习惯干预，压降晚年尾部破产冲击。',
    baselineSurvivalProb: headlineSurvivalProb,
    newSurvivalProb: hedgeNewSurvival,
    survivalProbabilityDelta: hedgeNewSurvival - headlineSurvivalProb,
    p50TerminalWealthDeltaReal: hedgeP50Delta,
    applicable: hedgeApplicable,
  });

  // 杠杆 4：提升组合年化预期实际收益 +1%
  const returnMc = runCounterfactualMc(sandboxInput, basePension, {
    marketAssumptions: {
      ...sandboxInput.marketAssumptions,
      portfolioNominalReturnMean:
        sandboxInput.marketAssumptions.portfolioNominalReturnMean +
        SENSITIVITY_LEVER_STEPS.realReturnBoost,
    },
  });
  const returnNewSurvival = returnMc.survivalProbabilities.targetMaxAge;
  const returnP50Delta = returnMc.terminalWealth.real.p50 - baseP50Real;
  allLevers.push({
    leverId: 'boost_real_return_1pct',
    label: '提升组合预期实际收益 1%',
    description: '通过更低费率、长期纪律化再平衡或多元资产分散，验证每提升 1%/年 预期收益的边际效应（不构成具体产品推荐）。',
    baselineSurvivalProb: headlineSurvivalProb,
    newSurvivalProb: returnNewSurvival,
    survivalProbabilityDelta: returnNewSurvival - headlineSurvivalProb,
    p50TerminalWealthDeltaReal: returnP50Delta,
    applicable: true,
  });

  allLevers.sort((a, b) => {
    if (a.applicable !== b.applicable) return a.applicable ? -1 : 1;
    if (Math.abs(b.survivalProbabilityDelta - a.survivalProbabilityDelta) > 1e-9) {
      return b.survivalProbabilityDelta - a.survivalProbabilityDelta;
    }
    return b.p50TerminalWealthDeltaReal - a.p50TerminalWealthDeltaReal;
  });

  const topRecommendations = allLevers.filter((l) => l.applicable).slice(0, 2);

  const formulaAudit: FormulaAuditEntry[] = [
    createAuditEntry({
      id: 'report_grade',
      module: 'report',
      title: '养老生存战力评级判定',
      expressionLatex: '\\text{Grade} = f(S_{\\max}, W_{T, P10}^{\\text{real}})',
      plainFormula: '按公开阈值表判定：S(≥95%且P10>0)、A(≥85%)、B+(≥75%)、B-(≥60%)、C(≥40%)、D(<40%)',
      inputsUsed: {
        headlineSurvivalPct: round2(headlineSurvivalProb * 100),
        p10TerminalWealthReal: round2(baseP10Real),
      },
      resultValue: gradeInfo.grade,
      unit: gradeInfo.label,
    }),
    createAuditEntry({
      id: 'report_crn_ablation',
      module: 'report',
      title: 'CRN 共同随机数消融归因',
      expressionLatex: '\\Delta S_k = S(\\text{Base} \\setminus k;\\; \\text{seed}) - S(\\text{Base};\\; \\text{seed})',
      plainFormula: '固定同一随机种子逐一移除单一风险因子，按存活率回升幅度排序锁定首要击穿变量',
      inputsUsed: {
        seed: baseMc.seed,
        topRiskFactor: topRiskTrigger?.factorId ?? 'none',
        topRiskGainPct: round2((topRiskTrigger?.survivalGainWhenAblated ?? 0) * 100),
      },
      resultValue: topRiskTrigger?.label ?? '当前防线未出现显著风险缺口',
      unit: '首要风险',
    }),
  ];

  return {
    grade: gradeInfo.grade,
    gradeLabel: gradeInfo.label,
    gradeRationale: gradeInfo.rationale,
    headlineSurvivalProb,
    topRiskTrigger,
    riskAttributions,
    allLevers,
    topRecommendations,
    formulaAudit,
  };
}
