import { MACRO_AND_SHOCK_DEFAULTS } from './policyParams';
import type {
  FormulaAuditEntry,
  HealthShockConfig,
  ParentShockConfig,
  ShockScheduleSummary,
  ShockYearCashflow,
} from './types';
import { createAuditEntry } from './utils/formulaAudit';
import { makeMonetaryPairFromReal, round2 } from './utils/money';
import { clamp } from './utils/prng';

export interface AnnualShockEvaluationParams {
  age: number;
  year: number;
  /** 距离测算起始年龄经过的整年数（t >= 0） */
  yearIndex: number;
  /** 当年累积普通 CPI 因子 */
  cumCpi: number;
  /** 普通 CPI 年化均值，用于分离“护工与医疗人力超额通胀” */
  cpiMean: number;
  healthShock: HealthShockConfig;
  parentShock: ParentShockConfig;
  /** 该随机路径已触发的重大疾病次数（封顶 2 次） */
  majorIllnessTriggerCount: number;
  /** 若提供随机抽取 u in [0,1)，则按概率随机触发大病；若省略则按确定性期望值计入 */
  majorIllnessRoll?: number;
}

export interface AnnualShockEvaluationOutput {
  cashflow: ShockYearCashflow;
  triggeredMajorIllness: boolean;
}

/**
 * 计算单年健康与家庭冲击现金流（供独立预览与蒙特卡洛路径共用，保证口径严格一致）
 */
export function evaluateAnnualShockForPath(
  params: AnnualShockEvaluationParams,
): AnnualShockEvaluationOutput {
  const {
    age,
    year,
    yearIndex,
    cumCpi,
    cpiMean,
    healthShock,
    parentShock,
    majorIllnessTriggerCount,
    majorIllnessRoll,
  } = params;

  const triggeredEvents: string[] = [];
  let selfHedgePremiumReal = 0;
  let selfMedicalAndCareReal = 0;
  let parentSupportReal = 0;
  let parentMedicalAndCareReal = 0;
  let triggeredMajorIllness = false;

  const safeCpiBase = Math.max(0.01, 1 + cpiMean);
  const selfCareExcessFactor = Math.pow((1 + healthShock.careInflationRate) / safeCpiBase, yearIndex);

  // 1) 个人健康折现、护工通胀与对冲卡牌
  if (healthShock.enabled) {
    const hedgeSpec = MACRO_AND_SHOCK_DEFAULTS.healthHedgeConfig[healthShock.hedges.medicalInsuranceTier];
    const hasLtc = healthShock.hedges.hasLongTermCareHedge;
    selfHedgePremiumReal =
      hedgeSpec.annualPremiumReal +
      (hasLtc ? MACRO_AND_SHOCK_DEFAULTS.longTermCareHedge.annualPremiumReal : 0);

    const habitDelay = clamp(healthShock.hedges.healthHabitDelayYears, 0, 10);
    const effectiveHealthyEnd = healthShock.healthyLifeExpectancy + habitDelay;
    const effectiveDisabilityStart = healthShock.disabilityStartAge + habitDelay;
    const effectiveDisabilityEnd =
      effectiveDisabilityStart + Math.max(0, healthShock.disabilityDurationYears);

    // 带病期基础年度自付医疗费（受护工/医疗人力超额通胀驱动）
    if (age >= effectiveHealthyEnd) {
      const oop =
        healthShock.annualBaseMedicalOopReal *
        selfCareExcessFactor *
        (1 - hedgeSpec.annualMedicalOopReduction);
      selfMedicalAndCareReal += oop;
      triggeredEvents.push('带病期慢性医疗自付');
    }

    // 失能期护工照护支出（受护工人力超额通胀驱动，可选长护保障对冲）
    if (age >= effectiveDisabilityStart && age < effectiveDisabilityEnd) {
      const ltcCoverage = hasLtc
        ? MACRO_AND_SHOCK_DEFAULTS.longTermCareHedge.nursingCostCoverageRatio
        : 0;
      const nursingCost =
        healthShock.annualNursingCareCostReal * selfCareExcessFactor * (1 - ltcCoverage);
      selfMedicalAndCareReal += nursingCost;
      triggeredEvents.push('失能照护与护工支出');
    }

    // 60 岁后重大疾病冲击（随机路径按概率触发且终身封顶；确定性调度计入期望成本）
    if (age >= 60 && healthShock.majorIllnessBaseCostReal > 0 && healthShock.majorIllnessAnnualProb > 0) {
      const netMajorCostReal =
        healthShock.majorIllnessBaseCostReal *
        (1 - hedgeSpec.majorIllnessOopReduction) *
        selfCareExcessFactor;

      if (majorIllnessRoll !== undefined) {
        if (
          majorIllnessTriggerCount < MACRO_AND_SHOCK_DEFAULTS.maxMajorIllnessTriggers &&
          majorIllnessRoll < healthShock.majorIllnessAnnualProb
        ) {
          selfMedicalAndCareReal += netMajorCostReal;
          triggeredMajorIllness = true;
          triggeredEvents.push('本人重大疾病冲击');
        }
      } else {
        selfMedicalAndCareReal += netMajorCostReal * healthShock.majorIllnessAnnualProb;
      }
    }
  }

  // 2) 父母养老冲击波（赡养生活缺口 + 高龄失能护工 + 中年阶段父母大病冲击）
  if (parentShock.enabled && parentShock.parents.length > 0) {
    const parentCareInflation = parentShock.careInflationRate ?? healthShock.careInflationRate;
    const parentCareExcessFactor = Math.pow((1 + parentCareInflation) / safeCpiBase, yearIndex);

    for (const parent of parentShock.parents) {
      const parentAge = parent.currentAge + yearIndex;
      if (parentAge > parent.expectedLifespan) continue;

      const shareCount = Math.max(1, parent.siblingShareCount);

      // 日常养老生活费缺口（自给率 < 1 且父母已满 60 岁）
      if (parentAge >= 60 && parent.pensionSelfSufficiencyRatio < 1) {
        const deficitRatio = clamp(1 - parent.pensionSelfSufficiencyRatio, 0, 1);
        parentSupportReal += (parent.monthlyLivingCostReal * 12 * deficitRatio) / shareCount;
      }

      // 父母失能照护窗口
      if (
        parentAge >= parent.careStartAge &&
        parentAge < parent.careStartAge + Math.max(0, parent.careDurationYears)
      ) {
        parentMedicalAndCareReal +=
          (parent.annualCareCostReal * parentCareExcessFactor) / shareCount;
        triggeredEvents.push(`${parent.label}失能照护`);
      }

      // 父母一次性重大医疗事件（区分职工/居民/无医保报销率与商保覆盖）
      if (parentAge === Math.round(parent.majorMedicalExpectedAge)) {
        const basicReimb =
          MACRO_AND_SHOCK_DEFAULTS.basicMedicalReimbursementRate[parent.medicalInsuranceType];
        const commFactor = parent.hasCommercialInsurance
          ? 1 - MACRO_AND_SHOCK_DEFAULTS.parentCommercialInsuranceOopReduction
          : 1;
        const netOopReal =
          parent.majorMedicalGrossCostReal *
          (1 - basicReimb) *
          commFactor *
          parentCareExcessFactor;
        parentMedicalAndCareReal += netOopReal / shareCount;
        triggeredEvents.push(`${parent.label}重大医疗冲击`);
      }
    }
  }

  const totalReal =
    selfMedicalAndCareReal + selfHedgePremiumReal + parentSupportReal + parentMedicalAndCareReal;

  return {
    triggeredMajorIllness,
    cashflow: {
      age,
      year,
      selfMedicalAndCareReal,
      selfMedicalAndCareNominal: selfMedicalAndCareReal * cumCpi,
      selfHedgePremiumReal,
      selfHedgePremiumNominal: selfHedgePremiumReal * cumCpi,
      parentSupportReal,
      parentSupportNominal: parentSupportReal * cumCpi,
      parentMedicalAndCareReal,
      parentMedicalAndCareNominal: parentMedicalAndCareReal * cumCpi,
      totalShockOutflow: makeMonetaryPairFromReal(totalReal, cumCpi),
      triggeredEvents,
    },
  };
}

export interface SimulateShockScheduleParams {
  baseYear: number;
  currentAge: number;
  maxAge: number;
  cpiMean?: number;
  healthShock: HealthShockConfig;
  parentShock: ParentShockConfig;
}

/**
 * 模块 4 主入口：生成确定性（期望值口径）健康与父母养老冲击现金流时间表
 */
export function simulateShockSchedule(params: SimulateShockScheduleParams): ShockScheduleSummary {
  const cpiMean = params.cpiMean ?? MACRO_AND_SHOCK_DEFAULTS.cpiMean;
  const timeline: ShockYearCashflow[] = [];

  let totalSelfReal = 0;
  let totalSelfNominal = 0;
  let totalParentReal = 0;
  let totalParentNominal = 0;
  let peakShockAge: number | null = null;
  let peakShockAmountReal = 0;

  for (let age = params.currentAge; age <= params.maxAge; age++) {
    const yearIndex = age - params.currentAge;
    const cumCpi = Math.pow(1 + cpiMean, yearIndex);
    const { cashflow } = evaluateAnnualShockForPath({
      age,
      year: params.baseYear + yearIndex,
      yearIndex,
      cumCpi,
      cpiMean,
      healthShock: params.healthShock,
      parentShock: params.parentShock,
      majorIllnessTriggerCount: 0,
      // 确定性预览使用期望成本
      majorIllnessRoll: undefined,
    });

    timeline.push(cashflow);

    const selfYearReal = cashflow.selfMedicalAndCareReal + cashflow.selfHedgePremiumReal;
    const selfYearNominal = cashflow.selfMedicalAndCareNominal + cashflow.selfHedgePremiumNominal;
    const parentYearReal = cashflow.parentSupportReal + cashflow.parentMedicalAndCareReal;
    const parentYearNominal = cashflow.parentSupportNominal + cashflow.parentMedicalAndCareNominal;

    totalSelfReal += selfYearReal;
    totalSelfNominal += selfYearNominal;
    totalParentReal += parentYearReal;
    totalParentNominal += parentYearNominal;

    if (cashflow.totalShockOutflow.real > peakShockAmountReal) {
      peakShockAmountReal = cashflow.totalShockOutflow.real;
      peakShockAge = age;
    }
  }

  const effectiveDisabilityStartAge =
    params.healthShock.disabilityStartAge +
    clamp(params.healthShock.hedges.healthHabitDelayYears, 0, 10);

  const formulaAudit: FormulaAuditEntry[] = [
    createAuditEntry({
      id: 'shock_care_inflation',
      module: 'shock',
      title: '护工与医疗人力超额通胀因子',
      expressionLatex:
        'F_{\\text{care}}(t) = \\left(\\frac{1 + r_{\\text{care}}}{1 + \\mu_{\\pi}}\\right)^t',
      plainFormula: '将护工与医疗人力通胀从普通 CPI 中独立拆出，度量失能照护支出相对普通购买力的真实膨胀倍数',
      inputsUsed: {
        careInflationRate: params.healthShock.careInflationRate,
        cpiMean,
        effectiveDisabilityStartAge,
        medicalInsuranceTier: params.healthShock.hedges.medicalInsuranceTier,
        hasLongTermCareHedge: params.healthShock.hedges.hasLongTermCareHedge,
      },
      resultValue: round2(totalSelfReal),
      unit: '元（累计本人健康支出）',
      basis: 'real',
    }),
    createAuditEntry({
      id: 'shock_parent_burden',
      module: 'shock',
      title: '父母养老冲击波累计挤出',
      expressionLatex:
        'S_{\\text{parent}}(t) = \\frac{1}{N_{\\text{sib}}}\\left(G_{\\text{living}} + C_{\\text{care}} F_{\\text{care}}(t) + M_{\\text{gross}}(1-r_{\\text{med}})(1-r_{\\text{comm}})F_{\\text{care}}(t)\\right)',
      plainFormula: '按子女分摊人数计算父母日常养老金缺口、高龄失能护工与大病自付冲击（区分职工/居民/无医保）',
      inputsUsed: {
        parentShockEnabled: params.parentShock.enabled,
        parentCount: params.parentShock.parents.length,
        peakShockAge: peakShockAge ?? '无',
      },
      resultValue: round2(totalParentReal),
      unit: '元（累计父母冲击支出）',
      basis: 'real',
    }),
  ];

  return {
    timeline,
    totalSelfHealthOutflow: { real: totalSelfReal, nominal: totalSelfNominal },
    totalParentShockOutflow: { real: totalParentReal, nominal: totalParentNominal },
    peakShockAge,
    peakShockAmountReal,
    effectiveDisabilityStartAge,
    formulaAudit,
  };
}
