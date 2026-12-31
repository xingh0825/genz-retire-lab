import { MACRO_AND_SHOCK_DEFAULTS, PILLAR3_PARAMS } from './policyParams';
import { evaluateAnnualShockForPath } from './shockEngine';
import type {
  FormulaAuditEntry,
  MonteCarloInput,
  MonteCarloResult,
  PensionYearRecord,
  RuinedAgeBin,
  WealthTrajectoryPoint,
} from './types';
import { createAuditEntry } from './utils/formulaAudit';
import { computePercentileBand, percentile, round2 } from './utils/money';
import { clamp, createPrng, sampleNormal } from './utils/prng';

/**
 * 模块 2：蒙特卡洛压力测试沙盘
 *
 * - 使用确定性 Mulberry32 PRNG + Box-Muller 正态采样，严禁 Math.random()。
 * - 在每条路径的每个年度无条件抽取 (cpi, portfolioReturn, illnessRoll)，
 *   保证 reportEngine 的 CRN（共同随机数）消融与敏感度测试零噪声同步。
 * - 在职期：年末收支结算（期初资产先计收益，再加减净储蓄/断缴/冲击现金流）。
 * - 退休期：年初先提取当年净缺口，剩余资产再承受当年收益（显性暴露顺序风险 SoRR）。
 */
export function runMonteCarlo(input: MonteCarloInput): MonteCarloResult {
  const iterations = Math.max(1, Math.round(input.iterations));
  const seed = input.seed >>> 0;
  const maxAge = Math.max(input.currentAge + 1, Math.round(input.maxAge));
  const numYears = maxAge - input.currentAge + 1;

  const rng = createPrng(seed);

  // 建立年龄 -> 养老金记录索引，并记录最后一条退休记录供超长寿年份延续
  const pensionByAge = new Map<number, PensionYearRecord>();
  let lastRetiredPensionReal = 0;
  for (const rec of input.pensionResult.timeline) {
    pensionByAge.set(rec.age, rec);
    if (rec.status === 'retired') {
      lastRetiredPensionReal = rec.annualPensionBenefit.real;
    }
  }

  // 第三支柱（可选）参数预处理
  const p3 = input.pillar3Input;
  const p3Enabled = p3 !== undefined && p3.annualContribution > 0;
  const p3EffectiveContribution = p3Enabled
    ? clamp(p3.annualContribution, 0, PILLAR3_PARAMS.annualContributionCap)
    : 0;
  const p3AfterTaxOutlayNom = p3Enabled ? p3EffectiveContribution * (1 - p3.marginalTaxRate) : 0;
  const p3Rate = p3Enabled ? p3.pillar3AnnualReturn - (p3.liquidityPenaltyRate ?? 0) : 0;
  const p3WithdrawalTax = p3Enabled ? (p3.withdrawalTaxRate ?? PILLAR3_PARAMS.withdrawalTaxRate) : 0;
  const p3HoldingYears = p3Enabled ? Math.max(1, p3.holdingYears) : 0;

  const {
    inflationMean,
    inflationStdDev,
    portfolioNominalReturnMean,
    portfolioNominalReturnStdDev,
  } = input.marketAssumptions;

  const overlay = input.sequenceRiskOverlay;
  const overlayApplied = Boolean(
    overlay?.enabled && overlay.forcedAnnualNominalReturns.length > 0,
  );

  // 使用紧凑类型数组按年份保存各路径年末净值，减少内存分配
  const realSnapshots: Float64Array[] = Array.from(
    { length: numYears },
    () => new Float64Array(iterations),
  );
  const nominalSnapshots: Float64Array[] = Array.from(
    { length: numYears },
    () => new Float64Array(iterations),
  );

  const ruinedAges: (number | null)[] = new Array(iterations).fill(null);
  const early5yCumRealReturns = new Float64Array(iterations);
  early5yCumRealReturns.fill(1);

  for (let i = 0; i < iterations; i++) {
    let liquidAssetsNom = Math.max(0, input.initialLiquidAssets);
    let pillar3AccountNom = 0;
    let pillar3Unlocked = false;
    let cumCpi = 1;
    let ruinedAge: number | null = null;
    let majorIllnessTriggerCount = 0;

    for (let t = 0; t < numYears; t++) {
      const age = input.currentAge + t;
      const year = input.baseYear + t;

      // 无条件抽取三项随机变量，维持 CRN 路径严格同步
      const rawCpi = sampleNormal(rng, inflationMean, inflationStdDev);
      const cpi = clamp(
        rawCpi,
        MACRO_AND_SHOCK_DEFAULTS.cpiFloor,
        MACRO_AND_SHOCK_DEFAULTS.cpiCeiling,
      );

      const rawRet = sampleNormal(rng, portfolioNominalReturnMean, portfolioNominalReturnStdDev);
      let portfolioReturn = clamp(
        rawRet,
        MACRO_AND_SHOCK_DEFAULTS.portfolioNominalReturnFloor,
        MACRO_AND_SHOCK_DEFAULTS.portfolioNominalReturnCeiling,
      );

      const illnessRoll = rng();

      // 显性化顺序风险（SoRR）叠加：在退休前后窗口覆盖为连续负收益
      if (overlayApplied && overlay) {
        const offsetFromRet = age - input.retirementAge;
        const idx = offsetFromRet - overlay.startOffsetFromRetirement;
        if (idx >= 0 && idx < overlay.forcedAnnualNominalReturns.length) {
          portfolioReturn = clamp(
            overlay.forcedAnnualNominalReturns[idx],
            MACRO_AND_SHOCK_DEFAULTS.portfolioNominalReturnFloor,
            MACRO_AND_SHOCK_DEFAULTS.portfolioNominalReturnCeiling,
          );
        }
      }

      if (t > 0) {
        cumCpi *= 1 + cpi;
      }

      // 统计退休后前 5 年实际累计收益，用于顺序风险诊断
      if (age >= input.retirementAge && age < input.retirementAge + 5) {
        const realReturn = (1 + portfolioReturn) / (1 + cpi) - 1;
        early5yCumRealReturns[i] *= 1 + realReturn;
      }

      const shockEval = evaluateAnnualShockForPath({
        age,
        year,
        yearIndex: t,
        cumCpi,
        cpiMean: inflationMean,
        healthShock: input.healthShock,
        parentShock: input.parentShock,
        majorIllnessTriggerCount,
        majorIllnessRoll: illnessRoll,
      });
      if (shockEval.triggeredMajorIllness) {
        majorIllnessTriggerCount += 1;
      }

      const pensionRec = pensionByAge.get(age);
      const shockOutflowNom = shockEval.cashflow.totalShockOutflow.nominal;

      if (age < input.retirementAge) {
        // 在职期：年末收支结算；若中年重大冲击耗尽流动资产则归零（不模拟无限高息负债滚存）
        const incomeMultiplier = pensionRec ? pensionRec.incomeMultiplier : 1;
        const incomeReal =
          input.annualPostTaxIncomeReal *
          Math.pow(1 + input.incomeRealGrowthRate, t) *
          incomeMultiplier;
        const incomeNom = incomeReal * cumCpi;
        const expenseNom = input.workingAnnualExpenseReal * cumCpi;
        const pensionOutflowNom = (pensionRec?.personalOutflow.real ?? 0) * cumCpi;

        let p3OutlayNomThisYear = 0;
        if (p3Enabled) {
          if (t < p3HoldingYears) {
            p3OutlayNomThisYear = p3AfterTaxOutlayNom;
            pillar3AccountNom = (pillar3AccountNom + p3EffectiveContribution) * (1 + p3Rate);
          } else {
            pillar3AccountNom *= 1 + p3Rate;
          }
        }

        const netCashflowNom =
          incomeNom - expenseNom - pensionOutflowNom - p3OutlayNomThisYear - shockOutflowNom;
        liquidAssetsNom = Math.max(0, liquidAssetsNom * (1 + portfolioReturn) + netCashflowNom);
      } else {
        // 退休期：首次进入退休解锁第三支柱税后金额；年初提取净缺口后再承受市场波动
        if (p3Enabled && !pillar3Unlocked && pillar3AccountNom > 0) {
          liquidAssetsNom += pillar3AccountNom * (1 - p3WithdrawalTax);
          pillar3AccountNom = 0;
          pillar3Unlocked = true;
        }

        const pensionRealForYear = pensionRec
          ? pensionRec.annualPensionBenefit.real
          : lastRetiredPensionReal;
        const pensionInflowNom = pensionRealForYear * cumCpi;
        const livingExpenseNom = input.retirementAnnualExpenseReal * cumCpi;
        const netDeficitNom = livingExpenseNom + shockOutflowNom - pensionInflowNom;

        if (ruinedAge !== null) {
          liquidAssetsNom = 0;
        } else {
          const afterWithdrawal = liquidAssetsNom - netDeficitNom;
          if (afterWithdrawal <= 0) {
            ruinedAge = age;
            liquidAssetsNom = 0;
          } else {
            liquidAssetsNom = Math.max(0, afterWithdrawal * (1 + portfolioReturn));
          }
        }
      }

      nominalSnapshots[t][i] = liquidAssetsNom;
      realSnapshots[t][i] = liquidAssetsNom / cumCpi;
    }

    ruinedAges[i] = ruinedAge;
  }

  // 存活概率：ruinedAge === null 或 ruinedAge > checkAge
  const computeSurvivalProb = (targetAge: number): number => {
    const checkAge = Math.min(targetAge, maxAge);
    let survived = 0;
    for (let i = 0; i < iterations; i++) {
      const rAge = ruinedAges[i];
      if (rAge === null || rAge > checkAge) {
        survived += 1;
      }
    }
    return survived / iterations;
  };

  // 分位数轨迹
  const trajectories: WealthTrajectoryPoint[] = [];
  for (let t = 0; t < numYears; t++) {
    trajectories.push({
      age: input.currentAge + t,
      year: input.baseYear + t,
      real: computePercentileBand(realSnapshots[t]),
      nominal: computePercentileBand(nominalSnapshots[t]),
    });
  }

  // 资金耗尽年龄分布
  const ruinedAgeList: number[] = [];
  const binCounts = new Map<number, number>();
  for (let i = 0; i < iterations; i++) {
    const rAge = ruinedAges[i];
    if (rAge !== null) {
      ruinedAgeList.push(rAge);
      binCounts.set(rAge, (binCounts.get(rAge) ?? 0) + 1);
    }
  }
  ruinedAgeList.sort((a, b) => a - b);

  const sortedAges = [...binCounts.keys()].sort((a, b) => a - b);
  let cumulativeProb = 0;
  const bins: RuinedAgeBin[] = sortedAges.map((age) => {
    const count = binCounts.get(age) ?? 0;
    const probability = count / iterations;
    cumulativeProb += probability;
    return {
      age,
      count,
      probability,
      cumulativeProbability: cumulativeProb,
    };
  });

  const ruinedCount = ruinedAgeList.length;
  const ruinProbability = ruinedCount / iterations;
  const medianRuinedAge = ruinedCount > 0 ? percentile(ruinedAgeList, 0.5) : null;
  const earliestRuinedAge = ruinedCount > 0 ? ruinedAgeList[0] : null;

  // 顺序风险专项诊断：退休后前 5 年实际累计收益最差 10% 路径 vs 其余路径破产率
  const pathOrder = Array.from({ length: iterations }, (_, idx) => idx).sort(
    (a, b) => early5yCumRealReturns[a] - early5yCumRealReturns[b],
  );
  const worstDecileSize = Math.max(1, Math.floor(iterations * 0.1));
  let worstDecileRuined = 0;
  let otherRuined = 0;
  for (let k = 0; k < iterations; k++) {
    const isRuined = ruinedAges[pathOrder[k]] !== null;
    if (k < worstDecileSize) {
      if (isRuined) worstDecileRuined += 1;
    } else if (isRuined) {
      otherRuined += 1;
    }
  }
  const otherSize = Math.max(1, iterations - worstDecileSize);
  const worstDecileEarlyReturnRuinProb = worstDecileRuined / worstDecileSize;
  const otherPathsRuinProb = otherSize > 0 ? otherRuined / otherSize : 0;
  // 若其余路径破产率为 0 但最差十分位存在破产，使用 1/iterations 作有限下限避免 JSON 中出现 Infinity
  const sorrAmplificationRatio =
    otherPathsRuinProb > 0
      ? worstDecileEarlyReturnRuinProb / otherPathsRuinProb
      : worstDecileEarlyReturnRuinProb > 0
        ? worstDecileEarlyReturnRuinProb / (1 / iterations)
        : 1;

  const lastPoint = trajectories[trajectories.length - 1];
  const survivalProbabilities = {
    age85: computeSurvivalProb(85),
    age90: computeSurvivalProb(90),
    age95: computeSurvivalProb(95),
    targetMaxAge: computeSurvivalProb(maxAge),
  };

  const formulaAudit: FormulaAuditEntry[] = [
    createAuditEntry({
      id: 'mc_retirement_step',
      module: 'monteCarlo',
      title: '退休期年度现金流递推（年初提取暴露顺序风险）',
      expressionLatex: 'W_{t+1} = \\max\\left(0, W_t - (E_t + S_t - P_t)\\right)\\cdot (1 + R_t)',
      plainFormula: '每年年初先扣减“基础生活开支 + 健康/家庭冲击 − 养老金收入”，剩余资产再乘当年随机收益率；一旦耗尽即记录破产年龄',
      inputsUsed: {
        iterations,
        seed,
        maxAge,
        inflationMean,
        inflationStdDev,
        portfolioNominalReturnMean,
        portfolioNominalReturnStdDev,
        overlayApplied,
      },
      resultValue: round2(survivalProbabilities.targetMaxAge * 100),
      unit: `%（存活至${maxAge}岁概率）`,
    }),
    createAuditEntry({
      id: 'mc_sorr_diag',
      module: 'monteCarlo',
      title: '收益率顺序风险（SoRR）放大倍数',
      expressionLatex: '\\text{Ratio}_{\\text{SoRR}} = \\frac{P(\\text{Ruin} \\mid R_{1..5} \\in \\text{Worst 10\\%})}{P(\\text{Ruin} \\mid \\text{Others})}',
      plainFormula: '对比“退休后前 5 年实际累计收益最差 10% 路径”与其余路径的破产率比值',
      inputsUsed: {
        worstDecileRuinPct: round2(worstDecileEarlyReturnRuinProb * 100),
        otherPathsRuinPct: round2(otherPathsRuinProb * 100),
      },
      resultValue: round2(sorrAmplificationRatio),
      unit: '倍',
    }),
  ];

  return {
    iterations,
    seed,
    maxAge,
    survivalProbabilities,
    trajectories,
    ruinedAgeDistribution: {
      ruinedCount,
      ruinProbability,
      medianRuinedAge,
      earliestRuinedAge,
      bins,
    },
    sequenceRiskDiagnostics: {
      worstDecileEarlyReturnRuinProb,
      otherPathsRuinProb,
      sorrAmplificationRatio,
      overlayApplied,
    },
    terminalWealth: {
      real: lastPoint.real,
      nominal: lastPoint.nominal,
    },
    formulaAudit,
  };
}
