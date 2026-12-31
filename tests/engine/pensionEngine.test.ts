import { describe, expect, it } from 'vitest';
import {
  calculatePension,
  computeStatutoryRetirement,
  computeTargetRetirement,
  getDivisorMonths,
  getMinContributionYears,
  type PensionInput,
} from '../../src/engine';

function makeGenZBaseInput(overrides: Partial<PensionInput> = {}): PensionInput {
  return {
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
    defaultContributionIndex: 1.2,
    careerEvents: [],
    assumptions: {
      cpiRate: 0.025,
      socialWageRealGrowth: 0.02,
      accountInterestRateNominal: 0.025,
      basicPensionDecayFactor: 1.0,
      postRetirementRealGrowth: 0,
      realDiscountRate: 0.02,
      targetLifeExpectancy: 85,
      shortfallStrategy: 'strict_ineligible',
    },
    ...overrides,
  };
}

describe('pensionEngine — 延迟退休与弹性退休映射', () => {
  it('正确映射改革前、过渡期与90后/00后终点法定退休年龄', () => {
    // 改革前（男 1964-12 仍按 60 岁）
    const preMale = computeStatutoryRetirement(1964, 12, 'male');
    expect(preMale.ageMonths).toBe(60 * 12);
    expect(preMale.delayFromOriginalMonths).toBe(0);

    // 过渡期（男 1965-01 延迟 1 个月 -> 60岁1个月；1969-01 延迟 13 个月 -> 61岁1个月）
    const transMale1 = computeStatutoryRetirement(1965, 1, 'male');
    expect(transMale1.ageMonths).toBe(60 * 12 + 1);
    const transMale2 = computeStatutoryRetirement(1969, 1, 'male');
    expect(transMale2.ageMonths).toBe(61 * 12 + 1);
    expect(transMale2.retirementYear).toBe(2030);

    // 90后/00后终点队列
    expect(computeStatutoryRetirement(1996, 6, 'male').ageMonths).toBe(63 * 12);
    expect(computeStatutoryRetirement(1998, 3, 'female_55').ageMonths).toBe(58 * 12);
    expect(computeStatutoryRetirement(2000, 10, 'female_50').ageMonths).toBe(55 * 12);
  });

  it('对弹性提前/延迟退休执行 36 个月上限及原法定退休年龄下限钳位', () => {
    const early = computeTargetRetirement(1996, 6, 'male', {
      mode: 'flexible_early',
      offsetMonths: 48, // 超出 36 个月上限
    });
    expect(early.ageMonths).toBe(60 * 12);

    const delay = computeTargetRetirement(1996, 6, 'male', {
      mode: 'flexible_delay',
      offsetMonths: 60, // 超出 36 个月上限
    });
    expect(delay.ageMonths).toBe(66 * 12);

    // 过渡期男 1965-01 法定 60岁1个月，不得低于原法定 60 岁
    const floorClamped = computeTargetRetirement(1965, 1, 'male', {
      mode: 'flexible_early',
      offsetMonths: 12,
    });
    expect(floorClamped.ageMonths).toBe(60 * 12);
  });

  it('计发月数表对零头月份向上取整并钳位 40..70 岁', () => {
    expect(getDivisorMonths(60 * 12)).toBe(139);
    expect(getDivisorMonths(60 * 12 + 1)).toBe(132); // 向上取整至 61 岁
    expect(getDivisorMonths(63 * 12)).toBe(117);
    expect(getDivisorMonths(55 * 12)).toBe(170);
    expect(getDivisorMonths(35 * 12)).toBe(233);
    expect(getDivisorMonths(75 * 12)).toBe(56);
  });
});

describe('pensionEngine — 15年 vs 20年最低缴费年限边界与《暂行办法》第七条', () => {
  it('正确映射 2029 (15年) -> 2030 (15.5年) -> 2039+ (20年)', () => {
    expect(getMinContributionYears(2025)).toBe(15);
    expect(getMinContributionYears(2029)).toBe(15);
    expect(getMinContributionYears(2030)).toBe(15.5);
    expect(getMinContributionYears(2031)).toBe(16);
    expect(getMinContributionYears(2038)).toBe(19.5);
    expect(getMinContributionYears(2039)).toBe(20);
    expect(getMinContributionYears(2060)).toBe(20);
  });

  it('2029 vs 2030 退休边界：同样 15 年缴费，弹性提前至 2029 达标而法定 2030 不达标', () => {
    // 1969-01 男：法定 2030-02（61岁1个月，门槛 15.5 年）；提前 13 个月至 2029-01（60岁，门槛 15 年）
    const base = makeGenZBaseInput({
      baseYear: 2026,
      birthYear: 1969,
      birthMonth: 1,
      currentAge: 57,
      cohort: 'male',
      pastContributionYears: 12,
    });

    const statutory2030 = calculatePension({
      ...base,
      retirementChoice: { mode: 'statutory' },
    });
    expect(statutory2030.eligibility.requiredMinYears).toBe(15.5);
    // 到 2030-02 共计 12 + 4 + 1/12 = 16.08 年；构造刚好 15 年情形：past = 10.9
    const exact15At2030 = calculatePension({
      ...base,
      pastContributionYears: 10.9,
      retirementChoice: { mode: 'statutory' },
    });
    expect(exact15At2030.eligibility.requiredMinYears).toBe(15.5);
    expect(exact15At2030.eligibility.accumulatedYearsAtTarget).toBeLessThan(15.5);
    expect(exact15At2030.eligibility.canReceiveMonthlyPension).toBe(false);
    expect(exact15At2030.firstMonthPension.total.real).toBe(0);

    // 弹性提前 13 个月至 2029-01，查表年份转为 2029（门槛 15 年）
    const early2029 = calculatePension({
      ...base,
      pastContributionYears: 12,
      retirementChoice: { mode: 'flexible_early', offsetMonths: 13 },
    });
    expect(early2029.eligibility.targetRetirementYear).toBe(2029);
    expect(early2029.eligibility.requiredMinYears).toBe(15);
    expect(early2029.eligibility.accumulatedYearsAtTarget).toBeCloseTo(15, 5);
    expect(early2029.eligibility.canReceiveMonthlyPension).toBe(true);
    expect(early2029.firstMonthPension.total.real).toBeGreaterThan(0);

    // 弹性延迟退休仍按本人法定退休年龄对应年份（2030）校验门槛 15.5 年
    const delayed = calculatePension({
      ...base,
      pastContributionYears: 12,
      retirementChoice: { mode: 'flexible_delay', offsetMonths: 24 },
    });
    expect(delayed.eligibility.requiredMinYears).toBe(15.5);
  });

  it('2039+ Gen Z 队列：15年/19年未达20年门槛时 strict 拒领，extend 自动延缴顺延起领', () => {
    // 1996-06 男，30岁起无历史缴费，63岁共 33 年；插入 18 年断缴 -> 仅 15 年
    const strict15 = calculatePension(
      makeGenZBaseInput({
        pastContributionYears: 0,
        careerEvents: [
          { id: 'gap-18', type: 'unemployment_gap', startAge: 40, durationYears: 18 },
        ],
        assumptions: { shortfallStrategy: 'strict_ineligible' },
      }),
    );
    expect(strict15.eligibility.requiredMinYears).toBe(20);
    expect(strict15.eligibility.accumulatedYearsAtTarget).toBe(15);
    expect(strict15.eligibility.shortfallYears).toBe(5);
    expect(strict15.eligibility.canReceiveMonthlyPension).toBe(false);
    expect(strict15.firstMonthPension.total.real).toBe(0);

    // 19 年仍未达标（< 20）
    const strict19 = calculatePension(
      makeGenZBaseInput({
        pastContributionYears: 0,
        careerEvents: [
          { id: 'gap-14', type: 'unemployment_gap', startAge: 40, durationYears: 14 },
        ],
        assumptions: { shortfallStrategy: 'strict_ineligible' },
      }),
    );
    expect(strict19.eligibility.accumulatedYearsAtTarget).toBe(19);
    expect(strict19.eligibility.canReceiveMonthlyPension).toBe(false);

    // 20 年整刚好达标
    const pass20 = calculatePension(
      makeGenZBaseInput({
        pastContributionYears: 0,
        careerEvents: [
          { id: 'gap-13', type: 'unemployment_gap', startAge: 40, durationYears: 13 },
        ],
        assumptions: { shortfallStrategy: 'strict_ineligible' },
      }),
    );
    expect(pass20.eligibility.accumulatedYearsAtTarget).toBe(20);
    expect(pass20.eligibility.canReceiveMonthlyPension).toBe(true);
    expect(pass20.firstMonthPension.total.real).toBeGreaterThan(0);

    // extend_contribution 策略将 15 年自动顺延 5 年至 68 岁起领
    const extended = calculatePension(
      makeGenZBaseInput({
        pastContributionYears: 0,
        careerEvents: [
          { id: 'gap-18', type: 'unemployment_gap', startAge: 40, durationYears: 18 },
        ],
        assumptions: { shortfallStrategy: 'extend_contribution' },
      }),
    );
    expect(extended.eligibility.canReceiveMonthlyPension).toBe(true);
    expect(extended.eligibility.effectiveClaimAge).toBe(68);
    expect(extended.eligibility.finalAccumulatedYears).toBe(20);
    expect(extended.eligibility.divisorMonths).toBe(75);
    expect(extended.firstMonthPension.total.real).toBeGreaterThan(0);
  });
});

describe('pensionEngine — 非线性职业时间轴与替代率衰减', () => {
  it('失业断缴不稀释历史平均缴费指数，但降低累计缴费年限与养老金现值', () => {
    const base = makeGenZBaseInput({
      pastAvgContributionIndex: 1.5,
      defaultContributionIndex: 1.5,
    });
    const continuous = calculatePension(base);
    const withGap = calculatePension({
      ...base,
      careerEvents: [
        { id: 'gap-5', type: 'unemployment_gap', startAge: 35, durationYears: 5 },
      ],
    });

    expect(withGap.averageContributionIndex).toBeCloseTo(1.5, 6);
    expect(withGap.eligibility.accumulatedYearsAtTarget).toBe(
      continuous.eligibility.accumulatedYearsAtTarget - 5,
    );
    expect(withGap.firstMonthPension.total.real).toBeLessThan(
      continuous.firstMonthPension.total.real,
    );
    expect(withGap.baselineComparison.deltaFirstMonthPensionReal).toBeLessThan(0);
    expect(withGap.formulaAudit.length).toBeGreaterThan(0);
  });

  it('灵活就业自费 20% 提高个人总投入成本，且替代率衰减系数仅作用于基础养老金', () => {
    const employed = calculatePension(makeGenZBaseInput());
    const flexible = calculatePension(
      makeGenZBaseInput({
        careerEvents: [
          {
            id: 'flex-10',
            type: 'flexible_employment',
            startAge: 35,
            durationYears: 10,
            contributionIndex: 1.2,
          },
        ],
      }),
    );

    expect(flexible.totalPersonalContribution.real).toBeGreaterThan(
      employed.totalPersonalContribution.real,
    );
    if (flexible.breakevenAge !== null && employed.breakevenAge !== null) {
      expect(flexible.breakevenAge).toBeGreaterThanOrEqual(employed.breakevenAge);
    }

    const decayed = calculatePension(
      makeGenZBaseInput({
        assumptions: {
          basicPensionDecayFactor: 0.85,
        },
      }),
    );
    expect(decayed.firstMonthPension.basic.real).toBeCloseTo(
      employed.firstMonthPension.basic.real * 0.85,
      2,
    );
    expect(decayed.firstMonthPension.personalAccount.real).toBeCloseTo(
      employed.firstMonthPension.personalAccount.real,
      2,
    );
  });
});
