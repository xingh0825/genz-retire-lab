import { MACRO_AND_SHOCK_DEFAULTS, PILLAR3_PARAMS } from './policyParams';
import type { FormulaAuditEntry, Pillar3Input, Pillar3Result } from './types';
import { createAuditEntry } from './utils/formulaAudit';
import { makeMonetaryPairFromNominal, round2 } from './utils/money';
import { clamp } from './utils/prng';

/**
 * 期初年金终值（Annuity-Due Future Value）
 * 每年年初投入 payment，按年化收益率 rate 复利 years 年。
 */
export function fvAnnuityDue(payment: number, rate: number, years: number): number {
  if (years <= 0 || payment === 0) return 0;
  if (Math.abs(rate) < 1e-10) {
    return payment * years;
  }
  return payment * ((Math.pow(1 + rate, years) - 1) / rate) * (1 + rate);
}

/**
 * 二分法求解单调递增函数 f(x) = target 的根（80 次迭代精度远高于 1e-6）
 */
function bisectRoot(
  fn: (x: number) => number,
  target: number,
  low: number,
  high: number,
  iterations = 80,
): number {
  let lo = low;
  let hi = high;
  const fLo = fn(lo) - target;
  const fHi = fn(hi) - target;
  if (fLo >= 0) return lo;
  if (fHi <= 0) return hi;

  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) * 0.5;
    const val = fn(mid) - target;
    if (Math.abs(val) < 1e-8) return mid;
    if (val < 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) * 0.5;
}

/**
 * 模块 3：第三支柱（个人养老金）节税精算器
 *
 * 采用严格的“等额税后现金投入”等价口径：
 * - 路径 A（个人养老金）：每年税前缴存 C，当期个税抵扣后个人实际掏出 C*(1 - τ)，退休领取按总额扣 3% 税：
 *   FV_A = (1 - wTax) * FV_due(C, r_p - λ, T)
 * - 路径 B（场外自由定投）：每年将同等税后现金 C*(1 - τ) 投入场外自由市场：
 *   FV_B = (1 - exitTax) * FV_due(C*(1 - τ), r_f, T)
 */
export function calculatePillar3(input: Pillar3Input): Pillar3Result {
  const cappedWarning = input.annualContribution > PILLAR3_PARAMS.annualContributionCap;
  const effectiveAnnualContribution = clamp(
    input.annualContribution,
    0,
    PILLAR3_PARAMS.annualContributionCap,
  );
  const tau = input.marginalTaxRate;
  const holdingYears = Math.max(1, input.holdingYears);
  const inflationRate = input.inflationRate ?? MACRO_AND_SHOCK_DEFAULTS.cpiMean;
  const withdrawalTaxRate = input.withdrawalTaxRate ?? PILLAR3_PARAMS.withdrawalTaxRate;
  const freeMarketExitTaxRate = input.freeMarketExitTaxRate ?? PILLAR3_PARAMS.freeMarketExitTaxRate;
  const liquidityPenaltyRate = input.liquidityPenaltyRate ?? 0;

  const annualAfterTaxOutlay = effectiveAnnualContribution * (1 - tau);
  const annualTaxSaved = effectiveAnnualContribution * tau;
  const totalTaxSavedNominal = annualTaxSaved * holdingYears;

  const effectivePillar3Rate = input.pillar3AnnualReturn - liquidityPenaltyRate;
  const grossPillar3Nominal = fvAnnuityDue(
    effectiveAnnualContribution,
    effectivePillar3Rate,
    holdingYears,
  );
  const withdrawalTaxPaidNominal = grossPillar3Nominal * withdrawalTaxRate;
  const pillar3NetNominal = grossPillar3Nominal * (1 - withdrawalTaxRate);

  const freeMarketNetNominal =
    fvAnnuityDue(annualAfterTaxOutlay, input.freeMarketAnnualReturn, holdingYears) *
    (1 - freeMarketExitTaxRate);

  const cumCpi = Math.pow(1 + inflationRate, holdingYears);
  const pillar3AfterTaxTerminal = makeMonetaryPairFromNominal(pillar3NetNominal, cumCpi);
  const freeMarketAfterTaxTerminal = makeMonetaryPairFromNominal(freeMarketNetNominal, cumCpi);
  const netAdvantage = makeMonetaryPairFromNominal(
    pillar3NetNominal - freeMarketNetNominal,
    cumCpi,
  );

  // 盈亏平衡收益率求解：保持另一端参数不变
  let breakevenPillar3Return = input.freeMarketAnnualReturn;
  let breakevenFreeMarketReturn = input.pillar3AnnualReturn;

  if (effectiveAnnualContribution > 0 && 1 - withdrawalTaxRate > 0) {
    const solvedEffP3 = bisectRoot(
      (r) => fvAnnuityDue(effectiveAnnualContribution, r, holdingYears) * (1 - withdrawalTaxRate),
      freeMarketNetNominal,
      -0.5,
      1.0,
    );
    breakevenPillar3Return = solvedEffP3 + liquidityPenaltyRate;
  }

  if (annualAfterTaxOutlay > 0 && 1 - freeMarketExitTaxRate > 0) {
    breakevenFreeMarketReturn = bisectRoot(
      (r) => fvAnnuityDue(annualAfterTaxOutlay, r, holdingYears) * (1 - freeMarketExitTaxRate),
      pillar3NetNominal,
      -0.5,
      1.0,
    );
  }

  const isWorthMaxingOut = netAdvantage.real > 0;

  let verdictSummary = '';
  if (effectiveAnnualContribution === 0) {
    verdictSummary = '当前年度缴存额为 0 元，未触发税收递延测算。';
  } else if (isWorthMaxingOut) {
    verdictSummary = `在 ${(tau * 100).toFixed(0)}% 边际税率与 ${holdingYears} 年持有期假设下，个人养老金税后现值优于等额场外自由定投 ${round2(netAdvantage.real).toLocaleString()} 元；若个人养老金年化收益率能维持在 ${(breakevenPillar3Return * 100).toFixed(2)}% 以上，数学上具备缴满 12,000 元的正期望（仍需评估长期资金锁定对流动性的约束）。`;
  } else {
    verdictSummary = `在 ${(tau * 100).toFixed(0)}% 边际税率下，领取期 3% 税负与预期收益差/流动性约束抵消了当期节税红利，税后现值落后等额场外定投 ${round2(Math.abs(netAdvantage.real)).toLocaleString()} 元；账户年化需至少达到 ${(breakevenPillar3Return * 100).toFixed(2)}% 才可打平。`;
  }

  const formulaAudit: FormulaAuditEntry[] = [
    createAuditEntry({
      id: 'pillar3_compare',
      module: 'pillar3',
      title: '第三支柱 vs 场外自由定投（等额税后投入）',
      expressionLatex:
        '\\Delta FV = (1 - 0.03)\\cdot FV_{\\text{due}}(C, r_p - \\lambda, T) - (1 - \\tau)\\cdot FV_{\\text{due}}(C, r_f, T)',
      plainFormula: '比较“税前缴存 C 且退休按总额扣 3% 税”与“每年将实际税后支出 C×(1−τ) 投入场外自由定投”的期末差额',
      inputsUsed: {
        effectiveAnnualContribution,
        cappedWarning,
        marginalTaxRate: tau,
        holdingYears,
        pillar3AnnualReturn: input.pillar3AnnualReturn,
        freeMarketAnnualReturn: input.freeMarketAnnualReturn,
        withdrawalTaxRate,
        liquidityPenaltyRate,
      },
      resultValue: round2(netAdvantage.real),
      unit: '元',
      basis: 'real',
      policySource: PILLAR3_PARAMS.source,
    }),
    createAuditEntry({
      id: 'pillar3_breakeven',
      module: 'pillar3',
      title: '盈亏平衡年化收益率阈值',
      expressionLatex: 'FV_A(r_p^*) = FV_B(r_f)',
      plainFormula: '在当前边际税率、持有期与场外预期收益率下，个人养老金账户至少需达到的年化收益率下限',
      inputsUsed: {
        marginalTaxRate: tau,
        holdingYears,
        freeMarketAnnualReturn: input.freeMarketAnnualReturn,
      },
      resultValue: round2(breakevenPillar3Return * 100),
      unit: '%/年',
      policySource: '二分法数值求解（精度 < 1e-6）',
    }),
  ];

  return {
    effectiveAnnualContribution,
    cappedWarning,
    annualAfterTaxOutlay,
    annualTaxSaved,
    totalTaxSavedNominal,
    withdrawalTaxPaidNominal,
    pillar3AfterTaxTerminal,
    freeMarketAfterTaxTerminal,
    netAdvantage,
    breakevenPillar3Return,
    breakevenFreeMarketReturn,
    isWorthMaxingOut,
    verdictSummary,
    formulaAudit,
  };
}
