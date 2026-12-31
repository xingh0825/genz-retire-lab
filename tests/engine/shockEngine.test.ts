import { describe, expect, it } from 'vitest';
import {
  calculatePension,
  runMonteCarlo,
  simulateShockSchedule,
  type HealthShockConfig,
  type ParentShockConfig,
} from '../../src/engine';

const DEFAULT_HEALTH_SHOCK: HealthShockConfig = {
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
};

const HEAVY_PARENT_SHOCK: ParentShockConfig = {
  enabled: true,
  parents: [
    {
      id: 'father',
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
      id: 'mother',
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

describe('shockEngine — 护工超额通胀、健康对冲与父母冲击波', () => {
  it('护工 5% 通胀相对 2.5% CPI 在 40 年后产生超过 2.5 倍的真实成本膨胀', () => {
    const lowCare = simulateShockSchedule({
      baseYear: 2026,
      currentAge: 36,
      maxAge: 85,
      cpiMean: 0.025,
      healthShock: { ...DEFAULT_HEALTH_SHOCK, careInflationRate: 0.025 },
      parentShock: { enabled: false, parents: [] },
    });
    const highCare = simulateShockSchedule({
      baseYear: 2026,
      currentAge: 36,
      maxAge: 85,
      cpiMean: 0.025,
      healthShock: { ...DEFAULT_HEALTH_SHOCK, careInflationRate: 0.05 },
      parentShock: { enabled: false, parents: [] },
    });

    const atAge76Low = lowCare.timeline.find((r) => r.age === 76)!;
    const atAge76High = highCare.timeline.find((r) => r.age === 76)!;
    const ratio = atAge76High.selfMedicalAndCareReal / atAge76Low.selfMedicalAndCareReal;
    expect(ratio).toBeGreaterThan(2.5);
    expect(highCare.formulaAudit.length).toBeGreaterThan(0);
  });

  it('开启百万医疗险、长护对冲与健康习惯推迟失能可显著压降本人健康总支出', () => {
    const unhedged = simulateShockSchedule({
      baseYear: 2026,
      currentAge: 30,
      maxAge: 95,
      cpiMean: 0.025,
      healthShock: DEFAULT_HEALTH_SHOCK,
      parentShock: { enabled: false, parents: [] },
    });
    const hedged = simulateShockSchedule({
      baseYear: 2026,
      currentAge: 30,
      maxAge: 95,
      cpiMean: 0.025,
      healthShock: {
        ...DEFAULT_HEALTH_SHOCK,
        hedges: {
          medicalInsuranceTier: 'million_medical',
          hasLongTermCareHedge: true,
          healthHabitDelayYears: 3,
        },
      },
      parentShock: { enabled: false, parents: [] },
    });

    expect(hedged.effectiveDisabilityStartAge).toBe(79);
    expect(hedged.totalSelfHealthOutflow.real).toBeLessThan(
      unhedged.totalSelfHealthOutflow.real,
    );
  });

  it('有无父母养老冲击波对蒙特卡洛存活率与 P50 终值造成显著挤出差异', () => {
    const pension = calculatePension({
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

    const baseMcInput = {
      baseYear: 2026,
      currentAge: 30,
      retirementAge: 63,
      maxAge: 95,
      iterations: 500,
      seed: 20260505,
      initialLiquidAssets: 100_000,
      annualPostTaxIncomeReal: 150_000,
      incomeRealGrowthRate: 0.005,
      workingAnnualExpenseReal: 120_000,
      retirementAnnualExpenseReal: 190_000,
      marketAssumptions: {
        inflationMean: 0.025,
        inflationStdDev: 0.015,
        portfolioNominalReturnMean: 0.05,
        portfolioNominalReturnStdDev: 0.12,
      },
      pensionResult: pension,
      healthShock: { ...DEFAULT_HEALTH_SHOCK, enabled: false },
    };

    const withoutParents = runMonteCarlo({
      ...baseMcInput,
      parentShock: { enabled: false, parents: [] },
    });
    const withParents = runMonteCarlo({
      ...baseMcInput,
      parentShock: HEAVY_PARENT_SHOCK,
    });

    expect(withParents.survivalProbabilities.targetMaxAge).toBeLessThan(
      withoutParents.survivalProbabilities.targetMaxAge,
    );
    expect(withParents.terminalWealth.real.p50).toBeLessThan(
      withoutParents.terminalWealth.real.p50,
    );
  });
});
