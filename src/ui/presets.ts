import { MACRO_AND_SHOCK_DEFAULTS, type SandboxInput } from '../engine';

export type ScenarioPresetId =
  | 'standard_genz'
  | 'career_gap_flexible'
  | 'only_child_parent_shock'
  | 'retirement_bear_sorr';

export interface ScenarioPresetMeta {
  id: ScenarioPresetId;
  title: string;
  subtitle: string;
  tag: string;
  createInput: () => SandboxInput;
}

function makeBaseInput(): SandboxInput {
  return {
    pensionInput: {
      baseYear: MACRO_AND_SHOCK_DEFAULTS.baseYear,
      birthYear: 1996,
      birthMonth: 6,
      currentAge: 30,
      cohort: 'male',
      retirementChoice: { mode: 'statutory', offsetMonths: 0 },
      pastContributionYears: 5,
      pastAvgContributionIndex: 1.0,
      currentPersonalAccountBalance: 40_000,
      localSocialAvgMonthlyWage: 10_000,
      defaultContributionIndex: 1.2,
      careerEvents: [],
      assumptions: {
        cpiRate: 0.025,
        socialWageRealGrowth: 0.015,
        accountInterestRateNominal: 0.025,
        basicPensionDecayFactor: 1.0,
        postRetirementRealGrowth: 0.0,
        realDiscountRate: 0.02,
        targetLifeExpectancy: 85,
        shortfallStrategy: 'extend_contribution',
      },
    },
    pillar3Input: {
      annualContribution: 12_000,
      marginalTaxRate: 0.2,
      holdingYears: 30,
      pillar3AnnualReturn: 0.035,
      freeMarketAnnualReturn: 0.05,
      inflationRate: 0.025,
      withdrawalTaxRate: 0.03,
      freeMarketExitTaxRate: 0.0,
      liquidityPenaltyRate: 0.0,
    },
    healthShock: {
      enabled: true,
      healthyLifeExpectancy: 70,
      disabilityStartAge: 76,
      disabilityDurationYears: 10,
      careInflationRate: 0.05,
      annualNursingCareCostReal: 72_000,
      annualBaseMedicalOopReal: 15_000,
      majorIllnessBaseCostReal: 250_000,
      majorIllnessAnnualProb: 0.025,
      hedges: {
        medicalInsuranceTier: 'none',
        hasLongTermCareHedge: false,
        healthHabitDelayYears: 0,
      },
    },
    parentShock: {
      enabled: false,
      parents: [],
    },
    maxAge: 95,
    iterations: 1_000,
    seed: MACRO_AND_SHOCK_DEFAULTS.defaultSeed,
    initialLiquidAssets: 150_000,
    annualPostTaxIncomeReal: 165_000,
    incomeRealGrowthRate: 0.01,
    workingAnnualExpenseReal: 118_000,
    retirementAnnualExpenseReal: 145_000,
    marketAssumptions: {
      inflationMean: 0.025,
      inflationStdDev: 0.015,
      portfolioNominalReturnMean: 0.055,
      portfolioNominalReturnStdDev: 0.12,
    },
    sequenceRiskOverlay: {
      enabled: false,
      startOffsetFromRetirement: 0,
      forcedAnnualNominalReturns: [-0.25, -0.2, -0.15],
    },
  };
}

export const SCENARIO_PRESETS: readonly ScenarioPresetMeta[] = [
  {
    id: 'standard_genz',
    title: '标准 95 后白领',
    subtitle: '30 岁男性、持续在职、开启失能护工通胀与个人养老金 20% 档',
    tag: '基准对照',
    createInput: () => makeBaseInput(),
  },
  {
    id: 'career_gap_flexible',
    title: '35 岁断缴 + 灵活就业',
    subtitle: '2 年失业断缴空窗 + 8 年 60% 基数灵活就业 + 基础养老金衰减 0.85',
    tag: '职业波动',
    createInput: () => {
      const input = makeBaseInput();
      input.pensionInput.careerEvents = [
        {
          id: 'evt-gap-35',
          type: 'unemployment_gap',
          startAge: 35,
          durationYears: 2,
          incomeMultiplier: 0,
          label: '35岁职业转型空窗期',
        },
        {
          id: 'evt-flex-37',
          type: 'flexible_employment',
          startAge: 37,
          durationYears: 8,
          contributionIndex: 0.6,
          incomeMultiplier: 0.72,
          label: '灵活就业按60%基数自费',
        },
      ];
      input.pensionInput.assumptions = {
        ...input.pensionInput.assumptions,
        basicPensionDecayFactor: 0.85,
      };
      return input;
    },
  },
  {
    id: 'only_child_parent_shock',
    title: '独生子女双亲压力',
    subtitle: '双亲城乡居民医保 + 30% 养老金自给率 + 中年医疗与高龄照护冲击',
    tag: '家庭负债',
    createInput: () => {
      const input = makeBaseInput();
      input.parentShock = {
        enabled: true,
        careInflationRate: 0.05,
        parents: [
          {
            id: 'parent-father',
            label: '父亲',
            currentAge: 58,
            expectedLifespan: 85,
            medicalInsuranceType: 'resident',
            pensionSelfSufficiencyRatio: 0.3,
            monthlyLivingCostReal: 3_000,
            hasCommercialInsurance: false,
            siblingShareCount: 1,
            careStartAge: 78,
            careDurationYears: 5,
            annualCareCostReal: 60_000,
            majorMedicalGrossCostReal: 300_000,
            majorMedicalExpectedAge: 75,
          },
          {
            id: 'parent-mother',
            label: '母亲',
            currentAge: 56,
            expectedLifespan: 87,
            medicalInsuranceType: 'resident',
            pensionSelfSufficiencyRatio: 0.3,
            monthlyLivingCostReal: 3_000,
            hasCommercialInsurance: false,
            siblingShareCount: 1,
            careStartAge: 79,
            careDurationYears: 5,
            annualCareCostReal: 60_000,
            majorMedicalGrossCostReal: 300_000,
            majorMedicalExpectedAge: 76,
          },
        ],
      };
      return input;
    },
  },
  {
    id: 'retirement_bear_sorr',
    title: '退休窗口连续熊市',
    subtitle: '开启顺序风险 (SoRR) 叠加：退休首 3 年遭遇 -25% / -20% / -15%',
    tag: '极端压力',
    createInput: () => {
      const input = makeBaseInput();
      input.sequenceRiskOverlay = {
        enabled: true,
        startOffsetFromRetirement: 0,
        forcedAnnualNominalReturns: [-0.25, -0.2, -0.15],
      };
      return input;
    },
  },
];

export function cloneSandboxInput(input: SandboxInput): SandboxInput {
  return JSON.parse(JSON.stringify(input)) as SandboxInput;
}

export function serializeScenario(input: SandboxInput): string {
  return JSON.stringify(
    {
      schema: 'genz-retire-lab/scenario-v1',
      exportedAt: new Date().toISOString(),
      input,
    },
    null,
    2,
  );
}

export type ParseScenarioResult =
  | { ok: true; input: SandboxInput }
  | { ok: false; error: string };

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function parseScenarioJson(raw: string): ParseScenarioResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'JSON 格式解析失败，请确认文件内容完整。' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: '配置结构无效：根节点必须是对象。' };
  }

  const record = parsed as Record<string, unknown>;
  const candidate =
    record.input && typeof record.input === 'object'
      ? (record.input as Record<string, unknown>)
      : record;

  if (!candidate.pensionInput || typeof candidate.pensionInput !== 'object') {
    return { ok: false, error: '缺少必填字段 pensionInput。' };
  }
  if (!candidate.healthShock || typeof candidate.healthShock !== 'object') {
    return { ok: false, error: '缺少必填字段 healthShock。' };
  }
  if (!candidate.parentShock || typeof candidate.parentShock !== 'object') {
    return { ok: false, error: '缺少必填字段 parentShock。' };
  }
  if (!candidate.marketAssumptions || typeof candidate.marketAssumptions !== 'object') {
    return { ok: false, error: '缺少必填字段 marketAssumptions。' };
  }

  const pension = candidate.pensionInput as Record<string, unknown>;
  if (
    !isFiniteNumber(pension.currentAge) ||
    !isFiniteNumber(pension.birthYear) ||
    !isFiniteNumber(pension.localSocialAvgMonthlyWage) ||
    !isFiniteNumber(candidate.initialLiquidAssets) ||
    !isFiniteNumber(candidate.annualPostTaxIncomeReal) ||
    !isFiniteNumber(candidate.workingAnnualExpenseReal) ||
    !isFiniteNumber(candidate.retirementAnnualExpenseReal)
  ) {
    return { ok: false, error: '关键数值字段缺失或包含非有限数字（NaN/Infinity）。' };
  }

  return { ok: true, input: candidate as unknown as SandboxInput };
}
