import { describe, expect, it } from 'vitest';
import {
  calculatePension,
  runMonteCarlo,
  type HealthShockConfig,
  type MonteCarloInput,
  type ParentShockConfig,
} from '../../src/engine';

const NO_HEALTH_SHOCK: HealthShockConfig = {
  enabled: false,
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
};

const NO_PARENT_SHOCK: ParentShockConfig = {
  enabled: false,
  parents: [],
};

function makeMcInput(overrides: Partial<MonteCarloInput> = {}): MonteCarloInput {
  const pensionResult = calculatePension({
    baseYear: 2026,
    birthYear: 1996,
    birthMonth: 6,
    currentAge: 30,
    cohort: 'male',
    retirementChoice: { mode: 'statutory' },
    pastContributionYears: 5,
    pastAvgContributionIndex: 1.0,
    currentPersonalAccountBalance: 40_000,
    localSocialAvgMonthlyWage: 10_000,
    defaultContributionIndex: 1.0,
    careerEvents: [],
  });

  return {
    baseYear: 2026,
    currentAge: 30,
    retirementAge: 63,
    maxAge: 95,
    iterations: 400,
    seed: 20260101,
    initialLiquidAssets: 200_000,
    annualPostTaxIncomeReal: 180_000,
    incomeRealGrowthRate: 0.015,
    workingAnnualExpenseReal: 110_000,
    retirementAnnualExpenseReal: 140_000,
    marketAssumptions: {
      inflationMean: 0.025,
      inflationStdDev: 0.015,
      portfolioNominalReturnMean: 0.055,
      portfolioNominalReturnStdDev: 0.12,
    },
    pensionResult,
    healthShock: NO_HEALTH_SHOCK,
    parentShock: NO_PARENT_SHOCK,
    ...overrides,
  };
}

describe('monteCarloEngine — 确定性种子与统计不变量', () => {
  it('相同 Seed 结果完全可复现，不同 Seed 输出存在合理差异', () => {
    const a = runMonteCarlo(makeMcInput({ seed: 42, iterations: 200 }));
    const b = runMonteCarlo(makeMcInput({ seed: 42, iterations: 200 }));
    const c = runMonteCarlo(makeMcInput({ seed: 99, iterations: 200 }));

    expect(a.survivalProbabilities).toEqual(b.survivalProbabilities);
    expect(a.terminalWealth.real.p50).toBe(b.terminalWealth.real.p50);
    expect(a.trajectories[20].real.p10).toBe(b.trajectories[20].real.p10);
    expect(a.terminalWealth.real.p50).not.toBe(c.terminalWealth.real.p50);
  });

  it('全轨迹分位数严格单调递增，存活率随年龄单调不增，且正通胀下名义值大于现值', () => {
    const res = runMonteCarlo(makeMcInput({ iterations: 300 }));

    for (const pt of res.trajectories) {
      expect(pt.real.p10).toBeLessThanOrEqual(pt.real.p25 + 1e-6);
      expect(pt.real.p25).toBeLessThanOrEqual(pt.real.p50 + 1e-6);
      expect(pt.real.p50).toBeLessThanOrEqual(pt.real.p75 + 1e-6);
      expect(pt.real.p75).toBeLessThanOrEqual(pt.real.p90 + 1e-6);
    }

    expect(res.survivalProbabilities.age85).toBeGreaterThanOrEqual(
      res.survivalProbabilities.age90,
    );
    expect(res.survivalProbabilities.age90).toBeGreaterThanOrEqual(
      res.survivalProbabilities.age95,
    );
    expect(res.terminalWealth.nominal.p50).toBeGreaterThan(res.terminalWealth.real.p50);
    expect(res.formulaAudit.length).toBeGreaterThan(0);
  });
});

describe('monteCarloEngine — 极端熊市与收益率顺序风险 (SoRR)', () => {
  it('退休窗口叠加连续熊市显著拉低存活率并提前耗尽年龄', () => {
    const baseInput = makeMcInput({
      currentAge: 62,
      retirementAge: 63,
      initialLiquidAssets: 2_800_000,
      retirementAnnualExpenseReal: 150_000,
      iterations: 500,
      seed: 777,
    });
    const basePension = calculatePension({
      baseYear: 2026,
      birthYear: 1964,
      birthMonth: 1,
      currentAge: 62,
      cohort: 'male',
      retirementChoice: { mode: 'statutory' },
      pastContributionYears: 30,
      pastAvgContributionIndex: 1.0,
      currentPersonalAccountBalance: 150_000,
      localSocialAvgMonthlyWage: 10_000,
      defaultContributionIndex: 1.0,
      careerEvents: [],
    });

    const baseline = runMonteCarlo({
      ...baseInput,
      pensionResult: basePension,
    });
    const bearOverlay = runMonteCarlo({
      ...baseInput,
      pensionResult: basePension,
      sequenceRiskOverlay: {
        enabled: true,
        startOffsetFromRetirement: 0,
        forcedAnnualNominalReturns: [-0.25, -0.20, -0.15],
      },
    });

    expect(bearOverlay.sequenceRiskDiagnostics.overlayApplied).toBe(true);
    expect(bearOverlay.survivalProbabilities.targetMaxAge).toBeLessThan(
      baseline.survivalProbabilities.targetMaxAge,
    );
    expect(bearOverlay.terminalWealth.real.p50).toBeLessThan(
      baseline.terminalWealth.real.p50,
    );
    if (
      bearOverlay.ruinedAgeDistribution.earliestRuinedAge !== null &&
      baseline.ruinedAgeDistribution.earliestRuinedAge !== null
    ) {
      expect(bearOverlay.ruinedAgeDistribution.earliestRuinedAge).toBeLessThanOrEqual(
        baseline.ruinedAgeDistribution.earliestRuinedAge,
      );
    }
  });

  it('相同几何平均收益率下，退休初期先熊后牛显著劣于先牛后熊', () => {
    const pension = calculatePension({
      baseYear: 2026,
      birthYear: 1963,
      birthMonth: 1,
      currentAge: 63,
      cohort: 'male',
      retirementChoice: { mode: 'statutory' },
      pastContributionYears: 30,
      pastAvgContributionIndex: 1.0,
      currentPersonalAccountBalance: 150_000,
      localSocialAvgMonthlyWage: 10_000,
      defaultContributionIndex: 1.0,
      careerEvents: [],
    });

    const detBase = makeMcInput({
      currentAge: 63,
      retirementAge: 63,
      maxAge: 85,
      iterations: 50,
      seed: 1,
      initialLiquidAssets: 1_500_000,
      retirementAnnualExpenseReal: 150_000,
      pensionResult: pension,
      marketAssumptions: {
        inflationMean: 0.0,
        inflationStdDev: 0.0,
        portfolioNominalReturnMean: 0.05,
        portfolioNominalReturnStdDev: 0.0,
      },
    });

    // 两组数列乘积完全相同：[-20%, -15%, +30%, +35%] 顺序对调
    const earlyBear = runMonteCarlo({
      ...detBase,
      sequenceRiskOverlay: {
        enabled: true,
        startOffsetFromRetirement: 0,
        forcedAnnualNominalReturns: [-0.20, -0.15, 0.30, 0.35],
      },
    });
    const earlyBull = runMonteCarlo({
      ...detBase,
      sequenceRiskOverlay: {
        enabled: true,
        startOffsetFromRetirement: 0,
        forcedAnnualNominalReturns: [0.35, 0.30, -0.15, -0.20],
      },
    });

    expect(earlyBear.terminalWealth.real.p50).toBeLessThan(earlyBull.terminalWealth.real.p50);
  });
});
