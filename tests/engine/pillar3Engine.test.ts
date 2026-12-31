import { describe, expect, it } from 'vitest';
import { calculatePillar3, fvAnnuityDue } from '../../src/engine';

describe('pillar3Engine — 3% vs 20% 边际税率盈亏反转与边界', () => {
  it('相同收益差下，3% 边际税率亏损而 20% 边际税率盈利（明确盈亏反转）', () => {
    const common = {
      annualContribution: 12_000,
      holdingYears: 20,
      pillar3AnnualReturn: 0.035,
      freeMarketAnnualReturn: 0.05,
      inflationRate: 0.025,
    };

    const lowTax = calculatePillar3({
      ...common,
      marginalTaxRate: 0.03,
    });
    const midTax = calculatePillar3({
      ...common,
      marginalTaxRate: 0.20,
    });

    // 3% 边际税率无期初税盾套利，且账户收益低于场外 1.5% -> 显著为负
    expect(lowTax.netAdvantage.real).toBeLessThan(0);
    expect(lowTax.isWorthMaxingOut).toBe(false);

    // 20% 边际税率具备 0.97 / 0.80 = 1.2125 期初杠杆 -> 盈亏翻正
    expect(midTax.netAdvantage.real).toBeGreaterThan(0);
    expect(midTax.isWorthMaxingOut).toBe(true);

    expect(midTax.annualTaxSaved).toBe(2_400);
    expect(lowTax.annualTaxSaved).toBe(360);
    expect(midTax.formulaAudit.length).toBeGreaterThan(0);
  });

  it('盈亏平衡收益率回代验证误差小于 1 元', () => {
    const base = {
      annualContribution: 12_000,
      marginalTaxRate: 0.10 as const,
      holdingYears: 25,
      pillar3AnnualReturn: 0.03,
      freeMarketAnnualReturn: 0.055,
      inflationRate: 0.025,
      liquidityPenaltyRate: 0.005,
    };

    const res = calculatePillar3(base);
    const verifyP3 = calculatePillar3({
      ...base,
      pillar3AnnualReturn: res.breakevenPillar3Return,
    });
    expect(Math.abs(verifyP3.netAdvantage.nominal)).toBeLessThan(1);

    const verifyFree = calculatePillar3({
      ...base,
      freeMarketAnnualReturn: res.breakevenFreeMarketReturn,
    });
    expect(Math.abs(verifyFree.netAdvantage.nominal)).toBeLessThan(1);
  });

  it('超出 12,000 元法定上限时自动钳位并告警；0% 税率固定承受 3% 领取税损耗', () => {
    const capped = calculatePillar3({
      annualContribution: 20_000,
      marginalTaxRate: 0,
      holdingYears: 15,
      pillar3AnnualReturn: 0.04,
      freeMarketAnnualReturn: 0.04,
    });
    expect(capped.cappedWarning).toBe(true);
    expect(capped.effectiveAnnualContribution).toBe(12_000);
    expect(capped.netAdvantage.real).toBeLessThan(0);
    expect(capped.isWorthMaxingOut).toBe(false);

    // 校验期初年金零利率边界
    expect(fvAnnuityDue(12_000, 0, 10)).toBe(120_000);
  });
});
