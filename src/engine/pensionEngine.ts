import {
  EMPLOYEE_PENSION_PARAMS,
  MACRO_AND_SHOCK_DEFAULTS,
  MIN_CONTRIBUTION_YEARS_RULE,
  PENSION_DIVISOR_MONTHS,
  STATUTORY_RETIREMENT_RULES,
} from './policyParams';
import type {
  CareerTimelineEvent,
  FormulaAuditEntry,
  PensionInput,
  PensionResult,
  PensionYearRecord,
  RetirementChoiceMode,
  StatutoryCohort,
} from './types';
import { createAuditEntry } from './utils/formulaAudit';
import { makeMonetaryPairFromNominal, round2 } from './utils/money';
import { clamp } from './utils/prng';

export interface ComputedRetirementDate {
  ageMonths: number;
  retirementYear: number;
  retirementMonth: number;
  delayFromOriginalMonths: number;
}

/**
 * 按 2024 年全国人大常委会《决定》计算法定退休年龄与年份
 * 公式：birthYM = birthYear * 12 + (birthMonth - 1)
 * 若 birthYM < startYM，延迟 0 月；否则按 stepCohortMonths 阶梯递增，上限为 targetAgeMonths。
 */
export function computeStatutoryRetirement(
  birthYear: number,
  birthMonth: number,
  cohort: StatutoryCohort,
): ComputedRetirementDate {
  const rule = STATUTORY_RETIREMENT_RULES[cohort];
  const safeMonth = clamp(Math.round(birthMonth), 1, 12);
  const birthYM = birthYear * 12 + (safeMonth - 1);
  const startYM = rule.cohortStartYear * 12 + (rule.cohortStartMonth - 1);

  const maxDelay = rule.targetAgeMonths - rule.originalAgeMonths;
  const delayFromOriginalMonths =
    birthYM < startYM
      ? 0
      : Math.min(
          (Math.floor((birthYM - startYM) / rule.stepCohortMonths) + 1) * rule.delayStepMonths,
          maxDelay,
        );

  const ageMonths = rule.originalAgeMonths + delayFromOriginalMonths;
  const retirementYM = birthYM + ageMonths;

  return {
    ageMonths,
    retirementYear: Math.floor(retirementYM / 12),
    retirementMonth: (retirementYM % 12) + 1,
    delayFromOriginalMonths,
  };
}

/**
 * 计算经《实施弹性退休制度暂行办法》合规钳位后的目标退休年龄与年份
 * - flexible_early：最长提前 36 个月，且不得低于原法定退休年龄（60/55/50）
 * - flexible_delay：最长延迟 36 个月
 */
export function computeTargetRetirement(
  birthYear: number,
  birthMonth: number,
  cohort: StatutoryCohort,
  retirementChoice: { mode: RetirementChoiceMode; offsetMonths?: number },
): ComputedRetirementDate & { statutory: ComputedRetirementDate } {
  const rule = STATUTORY_RETIREMENT_RULES[cohort];
  const statutory = computeStatutoryRetirement(birthYear, birthMonth, cohort);
  const rawOffset = clamp(Math.round(retirementChoice.offsetMonths ?? 0), 0, 36);

  let ageMonths = statutory.ageMonths;
  if (retirementChoice.mode === 'flexible_early') {
    const earlyOffset = clamp(rawOffset, 0, rule.maxEarlyMonths);
    ageMonths = Math.max(rule.originalAgeMonths, statutory.ageMonths - earlyOffset);
  } else if (retirementChoice.mode === 'flexible_delay') {
    const delayOffset = clamp(rawOffset, 0, rule.maxDelayMonths);
    ageMonths = statutory.ageMonths + delayOffset;
  }

  const safeMonth = clamp(Math.round(birthMonth), 1, 12);
  const birthYM = birthYear * 12 + (safeMonth - 1);
  const targetYM = birthYM + ageMonths;

  return {
    ageMonths,
    retirementYear: Math.floor(targetYM / 12),
    retirementMonth: (targetYM % 12) + 1,
    delayFromOriginalMonths: ageMonths - rule.originalAgeMonths,
    statutory,
  };
}

/**
 * 2030 年起最低缴费年限每年提高 6 个月（0.5 年），2039 年起固定为 20 年
 */
export function getMinContributionYears(lookupYear: number): number {
  if (lookupYear < MIN_CONTRIBUTION_YEARS_RULE.transitionStartYear) {
    return MIN_CONTRIBUTION_YEARS_RULE.baseMinYears;
  }
  if (lookupYear >= MIN_CONTRIBUTION_YEARS_RULE.transitionEndYear) {
    return MIN_CONTRIBUTION_YEARS_RULE.targetMinYears;
  }
  return (
    MIN_CONTRIBUTION_YEARS_RULE.baseMinYears +
    (lookupYear - (MIN_CONTRIBUTION_YEARS_RULE.transitionStartYear - 1)) *
      MIN_CONTRIBUTION_YEARS_RULE.annualIncrementYears
  );
}

/**
 * 按国发〔2005〕38 号计发月数表查询（存在零头月份时向上取整至下一整岁，区间钳位 40..70）
 */
export function getDivisorMonths(ageMonths: number): number {
  const roundedAge = Math.ceil(ageMonths / 12);
  const clampedAge = clamp(roundedAge, 40, 70);
  return PENSION_DIVISOR_MONTHS[clampedAge];
}

const EVENT_PRIORITY: Record<CareerTimelineEvent['type'], number> = {
  unemployment_gap: 3,
  flexible_employment: 2,
  salary_change: 1,
};

function resolveEventAtAge(
  events: readonly CareerTimelineEvent[],
  age: number,
): CareerTimelineEvent | null {
  let matched: CareerTimelineEvent | null = null;
  for (const event of events) {
    if (event.durationYears <= 0) continue;
    if (age >= event.startAge && age < event.startAge + event.durationYears) {
      if (!matched || EVENT_PRIORITY[event.type] > EVENT_PRIORITY[matched.type]) {
        matched = event;
      }
    }
  }
  return matched;
}

function clampContributionIndex(index: number): number {
  return clamp(
    index,
    EMPLOYEE_PENSION_PARAMS.contributionIndexFloor,
    EMPLOYEE_PENSION_PARAMS.contributionIndexCeiling,
  );
}

/** 内部核心执行器，通过 includeBaseline 避免基准对比递归调用 */
function computePensionCore(input: PensionInput, includeBaseline: boolean): PensionResult {
  const cpiRate = input.assumptions?.cpiRate ?? MACRO_AND_SHOCK_DEFAULTS.cpiMean;
  const socialWageRealGrowth =
    input.assumptions?.socialWageRealGrowth ?? MACRO_AND_SHOCK_DEFAULTS.socialWageRealGrowth;
  const accountInterestRateNominal =
    input.assumptions?.accountInterestRateNominal ??
    EMPLOYEE_PENSION_PARAMS.defaultAccountInterestRateNominal;
  const basicPensionDecayFactor =
    input.assumptions?.basicPensionDecayFactor ??
    EMPLOYEE_PENSION_PARAMS.replacementDecayPresets.statutory;
  const postRetirementRealGrowth = input.assumptions?.postRetirementRealGrowth ?? 0;
  const realDiscountRate = input.assumptions?.realDiscountRate ?? 0.02;
  const targetLifeExpectancy = input.assumptions?.targetLifeExpectancy ?? 85;
  const shortfallStrategy = input.assumptions?.shortfallStrategy ?? 'strict_ineligible';

  const target = computeTargetRetirement(
    input.birthYear,
    input.birthMonth,
    input.cohort,
    input.retirementChoice,
  );

  // 《实施弹性退休制度暂行办法》第七条：
  // - 弹性提前退休：按所选择退休时间对应年份的最低缴费年限
  // - 法定退休 / 弹性延迟退休：按本人法定退休年龄对应年份的最低缴费年限
  const eligibilityLookupYear =
    input.retirementChoice.mode === 'flexible_early'
      ? target.retirementYear
      : target.statutory.retirementYear;
  const requiredMinYears = getMinContributionYears(eligibilityLookupYear);

  const retireFloorAge = Math.floor(target.ageMonths / 12);
  const retireFrac = (target.ageMonths % 12) / 12;

  const nominalWageGrowthFactor = (1 + cpiRate) * (1 + socialWageRealGrowth);
  const defaultIndex = clampContributionIndex(input.defaultContributionIndex);

  let accumulatedYears = Math.max(0, input.pastContributionYears);
  let weightedIndexSum = accumulatedYears * clampContributionIndex(input.pastAvgContributionIndex);
  let accountBalanceNom = Math.max(0, input.currentPersonalAccountBalance);

  let totalFutureOutflowReal = 0;
  let totalFutureOutflowNominal = 0;

  const timeline: PensionYearRecord[] = [];

  const applyContributionStep = (
    yearIdx: number,
    weight: number,
    status: 'employed' | 'flexible' | 'gap' | 'extended_contribution',
    index: number,
  ) => {
    const annualSocialWageNom =
      input.localSocialAvgMonthlyWage * 12 * Math.pow(nominalWageGrowthFactor, yearIdx);
    const cumCpi = Math.pow(1 + cpiRate, yearIdx);

    let personalOutflowNom = 0;
    let creditedNom = 0;

    if (status === 'employed') {
      const baseNom = annualSocialWageNom * index * weight;
      personalOutflowNom = baseNom * EMPLOYEE_PENSION_PARAMS.employedPersonalRate;
      creditedNom = baseNom * EMPLOYEE_PENSION_PARAMS.employedPersonalRate;
      accumulatedYears += weight;
      weightedIndexSum += index * weight;
    } else if (status === 'flexible' || status === 'extended_contribution') {
      const baseNom = annualSocialWageNom * index * weight;
      personalOutflowNom = baseNom * EMPLOYEE_PENSION_PARAMS.flexibleTotalRate;
      creditedNom = baseNom * EMPLOYEE_PENSION_PARAMS.flexiblePersonalAccountRate;
      accumulatedYears += weight;
      weightedIndexSum += index * weight;
    } else {
      // gap: 年限 +0，缴费 +0，不稀释历史平均缴费指数，既有个人账户余额仍按记账利率复利生息
    }

    // 个人账户年中计息近似：期初余额计整期利息，当年新增入账计半期利息
    accountBalanceNom =
      accountBalanceNom * (1 + accountInterestRateNominal * weight) +
      creditedNom * (1 + 0.5 * accountInterestRateNominal * weight);

    const outflowPair = makeMonetaryPairFromNominal(personalOutflowNom, cumCpi);
    totalFutureOutflowReal += outflowPair.real;
    totalFutureOutflowNominal += outflowPair.nominal;

    return {
      personalOutflowNom,
      creditedNom,
      cumCpi,
    };
  };

  const resolveStepSpec = (
    age: number,
  ): {
    status: 'employed' | 'flexible' | 'gap';
    index: number;
    incomeMultiplier: number;
  } => {
    const event = resolveEventAtAge(input.careerEvents, age);
    if (!event) {
      return { status: 'employed', index: defaultIndex, incomeMultiplier: 1 };
    }
    if (event.type === 'unemployment_gap') {
      return {
        status: 'gap',
        index: 0,
        incomeMultiplier: event.incomeMultiplier ?? 0,
      };
    }
    if (event.type === 'flexible_employment') {
      return {
        status: 'flexible',
        index: clampContributionIndex(event.contributionIndex ?? EMPLOYEE_PENSION_PARAMS.contributionIndexFloor),
        incomeMultiplier: event.incomeMultiplier ?? 0.7,
      };
    }
    return {
      status: 'employed',
      index: clampContributionIndex(event.contributionIndex ?? defaultIndex),
      incomeMultiplier: event.incomeMultiplier ?? 1,
    };
  };

  // 1) 积累期：currentAge -> retireFloorAge（不含退休之后部分）
  let pendingPartialAge: {
    age: number;
    yearIdx: number;
    cumCpi: number;
    spec: ReturnType<typeof resolveStepSpec>;
    preOutflowNom: number;
    preCreditedNom: number;
  } | null = null;

  for (let age = input.currentAge; age < retireFloorAge; age++) {
    const yearIdx = age - input.currentAge;
    const spec = resolveStepSpec(age);
    const { personalOutflowNom, creditedNom, cumCpi } = applyContributionStep(
      yearIdx,
      1,
      spec.status,
      spec.index,
    );
    timeline.push({
      age,
      year: input.baseYear + yearIdx,
      status: spec.status,
      contributionIndex: spec.index,
      incomeMultiplier: spec.incomeMultiplier,
      personalOutflow: makeMonetaryPairFromNominal(personalOutflowNom, cumCpi),
      creditedToAccount: makeMonetaryPairFromNominal(creditedNom, cumCpi),
      personalAccountBalanceEnd: makeMonetaryPairFromNominal(accountBalanceNom, cumCpi),
      annualPensionBenefit: makeMonetaryPairFromNominal(0, cumCpi),
    });
  }

  // 若目标退休年龄存在零头月份（retireFrac > 0），先计入 retireFloorAge 的在职月份缴费
  if (retireFrac > 0 && retireFloorAge >= input.currentAge) {
    const yearIdx = retireFloorAge - input.currentAge;
    const spec = resolveStepSpec(retireFloorAge);
    const { personalOutflowNom, creditedNom, cumCpi } = applyContributionStep(
      yearIdx,
      retireFrac,
      spec.status,
      spec.index,
    );
    pendingPartialAge = {
      age: retireFloorAge,
      yearIdx,
      cumCpi,
      spec,
      preOutflowNom: personalOutflowNom,
      preCreditedNom: creditedNom,
    };
  }

  const accumulatedYearsAtTarget = accumulatedYears;
  const rawShortfall = requiredMinYears - accumulatedYearsAtTarget;
  const shortfallYears = rawShortfall > 1e-6 ? rawShortfall : 0;
  const isEligibleAtTargetAge = shortfallYears === 0;

  let canReceiveMonthlyPension = isEligibleAtTargetAge;
  let effectiveClaimAge = retireFloorAge + retireFrac;
  let effectiveClaimAgeMonths = target.ageMonths;
  let eligibilityReason = '';

  // 若未达标且策略为 extend_contribution，按灵活就业最低基数 0.6 延缴至满最低年限
  const catchupIndex = EMPLOYEE_PENSION_PARAMS.contributionIndexFloor;
  let startRetiredAge = retireFloorAge;
  let startRetiredFrac = 1 - retireFrac; // retireFloorAge 这一年中属于退休后的占比

  if (isEligibleAtTargetAge) {
    eligibilityReason = `达到目标退休时间时累计缴费 ${accumulatedYearsAtTarget.toFixed(1)} 年，满足 ${eligibilityLookupYear} 年最低缴费年限要求（${requiredMinYears.toFixed(1)} 年）。`;
  } else if (shortfallStrategy === 'strict_ineligible') {
    canReceiveMonthlyPension = false;
    eligibilityReason = `未达最低缴费年限：截至目标退休时间累计 ${accumulatedYearsAtTarget.toFixed(1)} 年，距 ${eligibilityLookupYear} 年法定门槛（${requiredMinYears.toFixed(1)} 年）仍差 ${shortfallYears.toFixed(1)} 年；按严格口径暂不可按月领取基本养老金。`;
  } else {
    canReceiveMonthlyPension = true;
    let remaining = shortfallYears;
    let catchupAge = retireFloorAge;

    // 先处理存在零头月份的当岁剩余部分
    if (pendingPartialAge) {
      const remFrac = 1 - retireFrac;
      const usedWeight = Math.min(remaining, remFrac);
      const { personalOutflowNom, creditedNom, cumCpi } = applyContributionStep(
        pendingPartialAge.yearIdx,
        usedWeight,
        'extended_contribution',
        catchupIndex,
      );
      remaining = Math.max(0, remaining - usedWeight);
      timeline.push({
        age: pendingPartialAge.age,
        year: input.baseYear + pendingPartialAge.yearIdx,
        status: 'extended_contribution',
        contributionIndex: catchupIndex,
        incomeMultiplier: 0,
        personalOutflow: makeMonetaryPairFromNominal(
          pendingPartialAge.preOutflowNom + personalOutflowNom,
          cumCpi,
        ),
        creditedToAccount: makeMonetaryPairFromNominal(
          pendingPartialAge.preCreditedNom + creditedNom,
          cumCpi,
        ),
        personalAccountBalanceEnd: makeMonetaryPairFromNominal(accountBalanceNom, cumCpi),
        annualPensionBenefit: makeMonetaryPairFromNominal(0, cumCpi),
      });
      pendingPartialAge = null;
      catchupAge += 1;
    }

    // 逐整年按灵活就业最低基数 0.6 延缴，直至满足最低缴费年限
    while (remaining > 1e-6) {
      const yearIdx = catchupAge - input.currentAge;
      const { personalOutflowNom, creditedNom, cumCpi } = applyContributionStep(
        yearIdx,
        1,
        'extended_contribution',
        catchupIndex,
      );
      remaining = Math.max(0, remaining - 1);
      timeline.push({
        age: catchupAge,
        year: input.baseYear + yearIdx,
        status: 'extended_contribution',
        contributionIndex: catchupIndex,
        incomeMultiplier: 0,
        personalOutflow: makeMonetaryPairFromNominal(personalOutflowNom, cumCpi),
        creditedToAccount: makeMonetaryPairFromNominal(creditedNom, cumCpi),
        personalAccountBalanceEnd: makeMonetaryPairFromNominal(accountBalanceNom, cumCpi),
        annualPensionBenefit: makeMonetaryPairFromNominal(0, cumCpi),
      });
      catchupAge += 1;
    }

    effectiveClaimAge = catchupAge;
    effectiveClaimAgeMonths = catchupAge * 12;
    startRetiredAge = catchupAge;
    startRetiredFrac = 1;
    eligibilityReason = `目标退休时仅累计 ${accumulatedYearsAtTarget.toFixed(1)} 年（差 ${shortfallYears.toFixed(1)} 年），已自动按灵活就业 60% 基数延缴至 ${effectiveClaimAge} 岁满足 ${requiredMinYears.toFixed(1)} 年门槛后起领。`;
  }

  const finalAccumulatedYears = accumulatedYears;
  const averageContributionIndex =
    finalAccumulatedYears > 0 ? weightedIndexSum / finalAccumulatedYears : 0;
  const divisorMonths = getDivisorMonths(effectiveClaimAgeMonths);

  // 2) 首月养老金拆分（基础养老金 + 个人账户养老金）
  const claimOffsetYears = Math.max(0, effectiveClaimAge - input.currentAge);
  const priorWageOffset = Math.max(0, Math.floor(effectiveClaimAge) - input.currentAge - 1);
  const priorYearSocialAvgMonthlyWageNom =
    input.localSocialAvgMonthlyWage * Math.pow(nominalWageGrowthFactor, priorWageOffset);
  const indexedMonthlyWageNom = priorYearSocialAvgMonthlyWageNom * averageContributionIndex;

  const basicMonthlyNomAtClaim = canReceiveMonthlyPension
    ? ((priorYearSocialAvgMonthlyWageNom + indexedMonthlyWageNom) / 2) *
      finalAccumulatedYears *
      EMPLOYEE_PENSION_PARAMS.basicPensionAnnualAccrual *
      basicPensionDecayFactor
    : 0;

  const personalMonthlyNomAtClaim = canReceiveMonthlyPension
    ? accountBalanceNom / divisorMonths
    : 0;

  const totalMonthlyNomAtClaim = basicMonthlyNomAtClaim + personalMonthlyNomAtClaim;
  const cumCpiAtClaim = Math.pow(1 + cpiRate, claimOffsetYears);

  const basicPair = makeMonetaryPairFromNominal(basicMonthlyNomAtClaim, cumCpiAtClaim);
  const personalPair = makeMonetaryPairFromNominal(personalMonthlyNomAtClaim, cumCpiAtClaim);
  const totalPair = makeMonetaryPairFromNominal(totalMonthlyNomAtClaim, cumCpiAtClaim);

  // 3) 退休期时间轴推演（一直到 max(targetLifeExpectancy, effectiveClaimAge + 1, 95)）
  const maxTimelineAge = Math.max(targetLifeExpectancy, Math.ceil(effectiveClaimAge) + 1, 95);
  let remainingAccountBalanceNom = accountBalanceNom;
  let lifetimeNpvReal = 0;
  let retirementBenefitRealWeightedSum = 0;
  let retirementBenefitNomWeightedSum = 0;
  let retirementYearsCount = 0;

  const totalPersonalContributionReal = input.currentPersonalAccountBalance + totalFutureOutflowReal;
  const totalPersonalContributionNominal =
    input.currentPersonalAccountBalance + totalFutureOutflowNominal;
  let cumulativePensionReal = 0;
  let breakevenAge: number | null = null;

  for (let age = startRetiredAge; age <= maxTimelineAge; age++) {
    const yearIdx = age - input.currentAge;
    const cumCpi = Math.pow(1 + cpiRate, yearIdx);
    const isFirstPartialYear = age === retireFloorAge && pendingPartialAge !== null;
    const retiredWeight = isFirstPartialYear ? startRetiredFrac : 1;
    const yearsSinceClaim = Math.max(0, age - effectiveClaimAge);

    const annualBenefitReal = canReceiveMonthlyPension
      ? totalPair.real * 12 * Math.pow(1 + postRetirementRealGrowth, yearsSinceClaim) * retiredWeight
      : 0;
    const annualBenefitNom = annualBenefitReal * cumCpi;

    // 仅作账面个人账户余额消耗记录；现实政策下领完后统筹基金终身续发
    const annualPersonalPartNom = canReceiveMonthlyPension
      ? personalPair.real *
        cumCpi *
        12 *
        Math.pow(1 + postRetirementRealGrowth, yearsSinceClaim) *
        retiredWeight
      : 0;
    remainingAccountBalanceNom = Math.max(0, remainingAccountBalanceNom - annualPersonalPartNom);

    if (age <= targetLifeExpectancy && retiredWeight > 0) {
      lifetimeNpvReal += annualBenefitReal / Math.pow(1 + realDiscountRate, yearIdx);
      retirementBenefitRealWeightedSum += annualBenefitReal;
      retirementBenefitNomWeightedSum += annualBenefitNom;
      retirementYearsCount += retiredWeight;
    }

    if (canReceiveMonthlyPension && retiredWeight > 0) {
      cumulativePensionReal += annualBenefitReal;
      if (breakevenAge === null && cumulativePensionReal >= totalPersonalContributionReal) {
        breakevenAge = age;
      }
    }

    timeline.push({
      age,
      year: input.baseYear + yearIdx,
      status: 'retired',
      contributionIndex: 0,
      incomeMultiplier: isFirstPartialYear ? pendingPartialAge!.spec.incomeMultiplier * retireFrac : 0,
      personalOutflow: makeMonetaryPairFromNominal(
        isFirstPartialYear ? pendingPartialAge!.preOutflowNom : 0,
        cumCpi,
      ),
      creditedToAccount: makeMonetaryPairFromNominal(
        isFirstPartialYear ? pendingPartialAge!.preCreditedNom : 0,
        cumCpi,
      ),
      personalAccountBalanceEnd: makeMonetaryPairFromNominal(remainingAccountBalanceNom, cumCpi),
      annualPensionBenefit: makeMonetaryPairFromNominal(annualBenefitNom, cumCpi),
    });

    if (isFirstPartialYear) {
      pendingPartialAge = null;
    }
  }

  const avgMonthlyReal =
    retirementYearsCount > 0 ? retirementBenefitRealWeightedSum / (retirementYearsCount * 12) : 0;
  const avgMonthlyNom =
    retirementYearsCount > 0 ? retirementBenefitNomWeightedSum / (retirementYearsCount * 12) : 0;

  // 基准线对比（无断缴/无灵活就业/按法定退休）
  let baselineFirstMonthPensionReal = totalPair.real;
  let baselineLifetimeNpvReal = lifetimeNpvReal;
  let baselineBreakevenAge = breakevenAge;

  if (includeBaseline) {
    const baseline = computePensionCore(
      {
        ...input,
        careerEvents: [],
        retirementChoice: { mode: 'statutory' },
      },
      false,
    );
    baselineFirstMonthPensionReal = baseline.firstMonthPension.total.real;
    baselineLifetimeNpvReal = baseline.lifetimePensionNpv.real;
    baselineBreakevenAge = baseline.breakevenAge;
  }

  const formulaAudit: FormulaAuditEntry[] = [
    createAuditEntry({
      id: 'pension_eligibility',
      module: 'pension',
      title: '退休资格与最低缴费年限校验',
      expressionLatex: 'Y_{\\text{acc}} \\ge Y_{\\min}(\\text{Year}_{\\text{lookup}})',
      plainFormula: '实际累计缴费年限需达到对应退休年份的法定最低缴费年限（2030年起由15年每年+0.5年至2039年20年）',
      inputsUsed: {
        cohort: input.cohort,
        mode: input.retirementChoice.mode,
        statutoryAgeYears: round2(target.statutory.ageMonths / 12),
        targetAgeYears: round2(target.ageMonths / 12),
        eligibilityLookupYear,
        requiredMinYears,
        accumulatedYearsAtTarget: round2(accumulatedYearsAtTarget),
        shortfallStrategy,
      },
      resultValue: canReceiveMonthlyPension ? `可领取（${effectiveClaimAge}岁起）` : '暂不可按月领取',
      unit: '资格',
      policySource: MIN_CONTRIBUTION_YEARS_RULE.source,
      note: eligibilityReason,
    }),
    createAuditEntry({
      id: 'pension_basic_monthly',
      module: 'pension',
      title: '首月基础养老金（现值）',
      expressionLatex:
        'P_{\\text{basic}} = \\frac{W_{\\text{prev}} (1 + \\bar{I})}{2} \\times N \\times 1\\% \\times \\alpha_{\\text{decay}}',
      plainFormula: '（退休前一年社平月工资 + 本人指数化月平均工资）÷ 2 × 累计缴费年限 × 1% × 替代率衰减系数',
      inputsUsed: {
        priorYearSocialAvgMonthlyWageReal: round2(priorYearSocialAvgMonthlyWageNom / cumCpiAtClaim),
        averageContributionIndex: round2(averageContributionIndex),
        finalAccumulatedYears: round2(finalAccumulatedYears),
        basicPensionDecayFactor,
      },
      resultValue: round2(basicPair.real),
      unit: '元/月',
      basis: 'real',
      policySource: '国发〔2005〕38号；替代率衰减系数为本沙盘压力测试参数',
    }),
    createAuditEntry({
      id: 'pension_personal_monthly',
      module: 'pension',
      title: '首月个人账户养老金（现值）',
      expressionLatex: 'P_{\\text{acct}} = \\frac{B_{\\text{acct}}}{M_{\\text{div}}(\\lceil \\text{Age} \\rceil)}',
      plainFormula: '退休时个人账户储存额 ÷ 对应退休年龄计发月数（个人账户领完后由统筹基金继续终身发放）',
      inputsUsed: {
        accountBalanceAtClaimReal: round2(accountBalanceNom / cumCpiAtClaim),
        divisorMonths,
        accountInterestRateNominal,
      },
      resultValue: round2(personalPair.real),
      unit: '元/月',
      basis: 'real',
      policySource: '国发〔2005〕38号《个人账户养老金计发月数表》',
    }),
    createAuditEntry({
      id: 'pension_npv',
      module: 'pension',
      title: '终身养老金净现值与回本年龄',
      expressionLatex:
        '\\text{NPV}_{\\text{real}} = \\sum_{t=t_{\\text{claim}}}^{T_{\\text{life}}} \\frac{P_t^{\\text{real}}}{(1+r_d)^t}',
      plainFormula: '将退休期至目标寿命期间全部年度养老金现值按实际折现率折现回基准年（nominal 口径为折算至起领年份现值）',
      inputsUsed: {
        realDiscountRate,
        targetLifeExpectancy,
        totalPersonalContributionReal: round2(totalPersonalContributionReal),
        breakevenAge: breakevenAge ?? '未回本',
      },
      resultValue: round2(lifetimeNpvReal),
      unit: '元',
      basis: 'real',
    }),
  ];

  return {
    eligibility: {
      statutoryRetirementAgeMonths: target.statutory.ageMonths,
      statutoryRetirementYear: target.statutory.retirementYear,
      targetRetirementAgeMonths: target.ageMonths,
      targetRetirementYear: target.retirementYear,
      effectiveClaimAge,
      requiredMinYears,
      accumulatedYearsAtTarget,
      finalAccumulatedYears,
      isEligibleAtTargetAge,
      canReceiveMonthlyPension,
      shortfallYears,
      divisorMonths,
      eligibilityReason,
    },
    averageContributionIndex,
    firstMonthPension: {
      basic: basicPair,
      personalAccount: personalPair,
      total: totalPair,
    },
    averageMonthlyPension: {
      real: avgMonthlyReal,
      nominal: avgMonthlyNom,
    },
    lifetimePensionNpv: {
      real: lifetimeNpvReal,
      nominal: lifetimeNpvReal * cumCpiAtClaim,
    },
    totalPersonalContribution: {
      real: totalPersonalContributionReal,
      nominal: totalPersonalContributionNominal,
    },
    breakevenAge,
    baselineComparison: {
      baselineFirstMonthPensionReal,
      deltaFirstMonthPensionReal: totalPair.real - baselineFirstMonthPensionReal,
      baselineLifetimeNpvReal,
      deltaLifetimeNpvReal: lifetimeNpvReal - baselineLifetimeNpvReal,
      baselineBreakevenAge,
      deltaBreakevenAge:
        breakevenAge !== null && baselineBreakevenAge !== null
          ? breakevenAge - baselineBreakevenAge
          : null,
    },
    timeline,
    formulaAudit,
  };
}

/**
 * 模块 1 主入口：计算中国城镇职工养老金待遇、非线性职业路径影响与基准差值
 */
export function calculatePension(input: PensionInput): PensionResult {
  return computePensionCore(input, true);
}
