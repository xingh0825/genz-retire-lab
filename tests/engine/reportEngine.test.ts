import { describe, expect, it } from 'vitest';
import {
  classifySurvivalGrade,
  runSandbox,
  type SandboxInput,
} from '../../src/engine';

function makeBaseSandbox(overrides: Partial<SandboxInput> = {}): SandboxInput {
  return {
    pensionInput: {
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
    },
    pillar3Input: {
      annualContribution: 12_000,
      marginalTaxRate: 0.20,
      holdingYears: 25,
      pillar3AnnualReturn: 0.035,
      freeMarketAnnualReturn: 0.05,
    },
    healthShock: {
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
    },
    parentShock: {
      enabled: false,
      parents: [],
    },
    maxAge: 95,
    iterations: 200,
    seed: 20260101,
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
    ...overrides,
  };
}

describe('reportEngine — 生存评级、CRN 消融归因与 Top 2 破局建议', () => {
  it('严格遵循公开评级规则表 S / A / B+ / B- / C / D', () => {
    expect(classifySurvivalGrade(0.96, 100_000).grade).toBe('S');
    // 存活率 >= 95% 但 P10 终值为 0 时不满足 S 的附加条件，回落至 A
    expect(classifySurvivalGrade(0.96, 0).grade).toBe('A');
    expect(classifySurvivalGrade(0.88, 0).grade).toBe('A');
    expect(classifySurvivalGrade(0.78, 0).grade).toBe('B+');
    expect(classifySurvivalGrade(0.65, 0).grade).toBe('B-');
    expect(classifySurvivalGrade(0.45, 0).grade).toBe('C');
    expect(classifySurvivalGrade(0.30, 0).grade).toBe('D');
  });

  it('当父母冲击波为主导拖累时，消融归因精准锁定 parent_shock 为 topRiskTrigger', () => {
    const out = runSandbox(
      makeBaseSandbox({
        parentShock: {
          enabled: true,
          parents: [
            {
              id: 'p1',
              label: '父亲',
              currentAge: 58,
              expectedLifespan: 85,
              medicalInsuranceType: 'resident',
              pensionSelfSufficiencyRatio: 0.2,
              monthlyLivingCostReal: 3_500,
              hasCommercialInsurance: false,
              siblingShareCount: 1,
              careStartAge: 76,
              careDurationYears: 6,
              annualCareCostReal: 70_000,
              majorMedicalGrossCostReal: 350_000,
              majorMedicalExpectedAge: 74,
            },
            {
              id: 'p2',
              label: '母亲',
              currentAge: 56,
              expectedLifespan: 87,
              medicalInsuranceType: 'resident',
              pensionSelfSufficiencyRatio: 0.2,
              monthlyLivingCostReal: 3_500,
              hasCommercialInsurance: false,
              siblingShareCount: 1,
              careStartAge: 77,
              careDurationYears: 6,
              annualCareCostReal: 70_000,
              majorMedicalGrossCostReal: 350_000,
              majorMedicalExpectedAge: 75,
            },
          ],
        },
      }),
    );

    expect(out.reportResult.topRiskTrigger).not.toBeNull();
    expect(out.reportResult.topRiskTrigger?.factorId).toBe('parent_shock');
    expect(out.reportResult.topRiskTrigger?.survivalGainWhenAblated).toBeGreaterThan(0);
    expect(out.reportResult.allLevers.length).toBe(4);
    expect(out.reportResult.topRecommendations.length).toBe(2);
    expect(out.formulaAudit.length).toBeGreaterThanOrEqual(8);
  });

  it('敏感度杠杆按存活率提升降序排列，Top 2 推荐均具备可操作性且单调有序', () => {
    const out = runSandbox(
      makeBaseSandbox({
        initialLiquidAssets: 120_000,
        retirementAnnualExpenseReal: 150_000,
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
      }),
    );

    expect(out.reportResult.allLevers.length).toBe(4);
    const recs = out.reportResult.topRecommendations;
    expect(recs.length).toBe(2);
    expect(recs[0].applicable).toBe(true);
    expect(recs[1].applicable).toBe(true);
    expect(recs[0].survivalProbabilityDelta).toBeGreaterThanOrEqual(
      recs[1].survivalProbabilityDelta,
    );
    expect(out.reportResult.riskAttributions.length).toBe(6);
  });
});
