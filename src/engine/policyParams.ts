import type {
  HealthHedgeTier,
  MarginalTaxRate,
  MedicalInsuranceType,
  StatutoryCohort,
  SurvivalGrade,
} from './types';

export const POLICY_METADATA = {
  version: '2026.1',
  effectiveDate: '2025-01-01',
  disclaimer:
    '本工具为开源个人养老财务压力测试与科普沙盘，所有结果均基于透明参数与数学假设推演，不构成任何投资、保险或理财产品建议。',
} as const;

/**
 * 1. 渐进式延迟法定退休年龄参数（2025年1月1日起施行）
 * 来源：《全国人大常委会关于实施渐进式延迟法定退休年龄的决定》（2024-09-13）
 *       《实施弹性退休制度暂行办法》（2025-01-01）
 */
export interface CohortRetirementRule {
  originalAgeMonths: number; // 原法定退休年龄（月）
  targetAgeMonths: number;   // 改革终点退休年龄（月）
  cohortStartYear: number;   // 开始受渐进延迟影响的起始出生年
  cohortStartMonth: number;  // 起始出生月
  stepCohortMonths: number;  // 每隔多少出生月延迟1步
  delayStepMonths: number;   // 每步延迟月数
  maxEarlyMonths: number;    // 弹性提前退休上限（36个月）
  maxDelayMonths: number;    // 弹性延迟退休上限（36个月）
}

export const STATUTORY_RETIREMENT_RULES: Record<StatutoryCohort, CohortRetirementRule> = {
  male: {
    originalAgeMonths: 60 * 12,
    targetAgeMonths: 63 * 12,
    cohortStartYear: 1965,
    cohortStartMonth: 1,
    stepCohortMonths: 4,
    delayStepMonths: 1,
    maxEarlyMonths: 36,
    maxDelayMonths: 36,
  },
  female_55: {
    originalAgeMonths: 55 * 12,
    targetAgeMonths: 58 * 12,
    cohortStartYear: 1970,
    cohortStartMonth: 1,
    stepCohortMonths: 4,
    delayStepMonths: 1,
    maxEarlyMonths: 36,
    maxDelayMonths: 36,
  },
  female_50: {
    originalAgeMonths: 50 * 12,
    targetAgeMonths: 55 * 12,
    cohortStartYear: 1975,
    cohortStartMonth: 1,
    stepCohortMonths: 2,
    delayStepMonths: 1,
    maxEarlyMonths: 36,
    maxDelayMonths: 36,
  },
};

/**
 * 2. 最低缴费年限过渡规则（2030年1月1日起每年提高6个月，2039年达20年）
 * 来源：《全国人大常委会关于实施渐进式延迟法定退休年龄的决定》附件二
 *       《实施弹性退休制度暂行办法》第七条：
 *       - 弹性提前退休：按所选择退休时间对应年份的最低缴费年限
 *       - 弹性延迟退休：按本人法定退休年龄对应年份的最低缴费年限
 */
export const MIN_CONTRIBUTION_YEARS_RULE = {
  baseMinYears: 15,
  targetMinYears: 20,
  transitionStartYear: 2030,
  transitionEndYear: 2039,
  annualIncrementYears: 0.5,
  source: '2024年全国人大常委会《决定》及2025年《实施弹性退休制度暂行办法》第七条',
} as const;

/**
 * 3. 个人账户养老金计发月数表（40–70周岁）
 * 来源：国务院《关于完善企业职工基本养老保险制度的决定》（国发〔2005〕38号）
 */
export const PENSION_DIVISOR_MONTHS: Readonly<Record<number, number>> = {
  40: 233, 41: 230, 42: 226, 43: 223, 44: 220,
  45: 216, 46: 212, 47: 208, 48: 204, 49: 199,
  50: 195, 51: 190, 52: 185, 53: 180, 54: 175,
  55: 170, 56: 164, 57: 158, 58: 152, 59: 145,
  60: 139, 61: 132, 62: 125, 63: 117, 64: 109,
  65: 101, 66: 93,  67: 84,  68: 75,  69: 65,
  70: 56,
};

/**
 * 4. 城镇职工基本养老保险缴费与计发参数
 */
export const EMPLOYEE_PENSION_PARAMS = {
  /** 单位职工：单位 16% 进统筹 + 个人 8% 进个人账户 */
  employedPersonalRate: 0.08,
  employedEmployerPoolingRate: 0.16,
  /** 灵活就业：个人全额缴 20%（12% 进统筹 + 8% 进个人账户） */
  flexibleTotalRate: 0.20,
  flexiblePersonalAccountRate: 0.08,
  flexiblePoolingRate: 0.12,
  /** 缴费基数上下限（相对当地上年度全口径社平工资） */
  contributionIndexFloor: 0.6,
  contributionIndexCeiling: 3.0,
  /** 基础养老金每满 1 年缴费计发比例 */
  basicPensionAnnualAccrual: 0.01,
  /** 默认长期个人账户名义记账利率（结合近年利率下行趋势，审慎默认 2.5%） */
  defaultAccountInterestRateNominal: 0.025,
  /** 2016–2025 全国统一职工养老个人账户历史记账利率（供前端审计卡片参考） */
  historicalAccountInterestRates: {
    2016: 0.0831, 2017: 0.0712, 2018: 0.0829, 2019: 0.0761, 2020: 0.0604,
    2021: 0.0669, 2022: 0.0612, 2023: 0.0397, 2024: 0.0262, 2025: 0.0150,
  } as Readonly<Record<number, number>>,
  /** 未来替代率衰减情景预设 */
  replacementDecayPresets: {
    statutory: 1.0,    // 严格现行公式（无衰减）
    cautious: 0.85,    // 老龄化中性压力（统筹支付打85折）
    pessimistic: 0.70, // 深度老龄化压力（统筹支付打7折）
  },
} as const;

/**
 * 5. 第三支柱（个人养老金）税收参数
 * 来源：财政部、税务总局公告2022年第34号
 */
export const PILLAR3_PARAMS = {
  annualContributionCap: 12_000,
  withdrawalTaxRate: 0.03,
  freeMarketExitTaxRate: 0.0,
  marginalTaxRates: [0, 0.03, 0.10, 0.20, 0.25, 0.30, 0.35, 0.45] as readonly MarginalTaxRate[],
  source: '《关于个人养老金有关个人所得税政策的公告》（财政部 税务总局公告2022年第34号）',
} as const;

/**
 * 6. 宏观、失能护工通胀与对冲卡牌默认参数
 */
export const MACRO_AND_SHOCK_DEFAULTS = {
  baseYear: 2026,
  defaultMaxAge: 95,
  defaultIterations: 1_000,
  defaultSeed: 20260101,
  cpiMean: 0.025,
  cpiStdDev: 0.015,
  cpiFloor: -0.02,
  cpiCeiling: 0.12,
  socialWageRealGrowth: 0.02,
  portfolioNominalReturnMean: 0.055,
  portfolioNominalReturnStdDev: 0.12,
  portfolioNominalReturnFloor: -0.95,
  portfolioNominalReturnCeiling: 2.0,
  /** 护工与医疗人力年化通胀率（高于普通 CPI 2.5 个百分点，反映老龄化护理人力稀缺） */
  careInflationRate: 0.05,
  healthyLifeExpectancy: 70,
  disabilityStartAge: 76,
  disabilityDurationYears: 10,
  annualNursingCareCostReal: 72_000,  // 约 6,000 元/月（现值）
  annualBaseMedicalOopReal: 15_000,
  majorIllnessBaseCostReal: 250_000,
  majorIllnessAnnualProb: 0.025,
  maxMajorIllnessTriggers: 2,
  /** 不同基本医保类型对大病合规费用的综合报销比例（简化均值） */
  basicMedicalReimbursementRate: {
    employee: 0.78,
    resident: 0.55,
    none: 0.0,
  } as Readonly<Record<MedicalInsuranceType, number>>,
  /** 个人商保/惠民保对冲效果（报销剩余自付比例 + 年均保费现值估算） */
  healthHedgeConfig: {
    none: {
      majorIllnessOopReduction: 0.0,
      annualMedicalOopReduction: 0.0,
      annualPremiumReal: 0,
    },
    huiminbao: {
      majorIllnessOopReduction: 0.45,
      annualMedicalOopReduction: 0.20,
      annualPremiumReal: 180,
    },
    million_medical: {
      majorIllnessOopReduction: 0.80,
      annualMedicalOopReduction: 0.50,
      annualPremiumReal: 1_200,
    },
  } as Readonly<Record<HealthHedgeTier, {
    majorIllnessOopReduction: number;
    annualMedicalOopReduction: number;
    annualPremiumReal: number;
  }>>,
  /** 长期护理对冲（如长护险/商业护理保障）对失能护工费的覆盖比例及年保费现值 */
  longTermCareHedge: {
    nursingCostCoverageRatio: 0.40,
    annualPremiumReal: 1_800,
  },
  /** 父母商保覆盖对大病自付的额外削减系数 */
  parentCommercialInsuranceOopReduction: 0.50,
} as const;

/**
 * 7. 生存评级规则表（严格透明、供报告面板公开）
 */
export interface SurvivalGradeRule {
  grade: SurvivalGrade;
  minSurvivalProb: number;
  requirePositiveP10?: boolean;
  label: string;
}

export const SURVIVAL_GRADE_RULES: readonly SurvivalGradeRule[] = [
  { grade: 'S',  minSurvivalProb: 0.95, requirePositiveP10: true, label: '反脆弱防线（极端长尾仍具安全垫）' },
  { grade: 'A',  minSurvivalProb: 0.85, label: '稳健达标（高概率安稳覆盖至终点年龄）' },
  { grade: 'B+', minSurvivalProb: 0.75, label: '基本安全（常规情景稳健，长尾冲击需加固）' },
  { grade: 'B-', minSurvivalProb: 0.60, label: '脆弱平衡（遭遇顺序风险或家庭冲击易击穿）' },
  { grade: 'C',  minSurvivalProb: 0.40, label: '高危缺口（超过四成路径面临晚年资金耗尽）' },
  { grade: 'D',  minSurvivalProb: 0.00, label: '防线失守（现行路径难以支撑基本养老目标）' },
];

/**
 * 8. 关键破局招（敏感度测试固定步长）
 */
export const SENSITIVITY_LEVER_STEPS = {
  delayRetirementYears: 2,
  savingsRateIncreaseOfIncome: 0.05, // 储蓄增加额 = 税后年收入 * 5%（等额压缩当期非必要消费）
  healthHedgeHabitDelayYears: 2,     // 开启百万医疗险 + 推迟失能 2 年
  realReturnBoost: 0.01,             // 资产组合年化预期实际收益 +1%
} as const;
