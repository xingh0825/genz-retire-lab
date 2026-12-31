import { runMonteCarlo } from './monteCarloEngine';
import { calculatePension } from './pensionEngine';
import { calculatePillar3 } from './pillar3Engine';
import { MACRO_AND_SHOCK_DEFAULTS } from './policyParams';
import { generateSurvivalReport } from './reportEngine';
import { simulateShockSchedule } from './shockEngine';
import type { SandboxInput, SandboxOutput } from './types';

/**
 * 顶层沙盘编排器：串联模块 1–5，输出完整可审计沙盘结果
 */
export function runSandbox(input: SandboxInput): SandboxOutput {
  const maxAge = input.maxAge ?? MACRO_AND_SHOCK_DEFAULTS.defaultMaxAge;
  const iterations = input.iterations ?? MACRO_AND_SHOCK_DEFAULTS.defaultIterations;
  const seed = input.seed ?? MACRO_AND_SHOCK_DEFAULTS.defaultSeed;

  const pensionResult = calculatePension(input.pensionInput);
  const pillar3Result = input.pillar3Input ? calculatePillar3(input.pillar3Input) : null;

  const shockSummary = simulateShockSchedule({
    baseYear: input.pensionInput.baseYear,
    currentAge: input.pensionInput.currentAge,
    maxAge,
    cpiMean: input.marketAssumptions.inflationMean,
    healthShock: input.healthShock,
    parentShock: input.parentShock,
  });

  const retirementAge = Math.round(pensionResult.eligibility.effectiveClaimAge);
  const monteCarloResult = runMonteCarlo({
    baseYear: input.pensionInput.baseYear,
    currentAge: input.pensionInput.currentAge,
    retirementAge,
    maxAge,
    iterations,
    seed,
    initialLiquidAssets: input.initialLiquidAssets,
    annualPostTaxIncomeReal: input.annualPostTaxIncomeReal,
    incomeRealGrowthRate: input.incomeRealGrowthRate,
    workingAnnualExpenseReal: input.workingAnnualExpenseReal,
    retirementAnnualExpenseReal: input.retirementAnnualExpenseReal,
    marketAssumptions: input.marketAssumptions,
    pensionResult,
    pillar3Input: input.pillar3Input,
    healthShock: input.healthShock,
    parentShock: input.parentShock,
    sequenceRiskOverlay: input.sequenceRiskOverlay,
    geoArbitrage: input.geoArbitrage,
  });

  const reportResult = generateSurvivalReport(input, pensionResult, monteCarloResult);

  return {
    pensionResult,
    pillar3Result,
    shockSummary,
    monteCarloResult,
    reportResult,
    formulaAudit: [
      ...pensionResult.formulaAudit,
      ...(pillar3Result?.formulaAudit ?? []),
      ...shockSummary.formulaAudit,
      ...monteCarloResult.formulaAudit,
      ...reportResult.formulaAudit,
    ],
  };
}
