// ============================================================================
// 0. 通用基础类型与公式透明审计契约
// ============================================================================

export type DisplayBasis = 'real' | 'nominal';

/** 同时携带剔除通胀现值（主视角）与名义值，避免前端重复推演 */
export interface MonetaryPair {
  /** 折算回基准年（baseYear）购买力的现值（元） */
  real: number;
  /** 发生当年未剔除通胀的名义金额（元） */
  nominal: number;
}

/** 供前端「公式透明面板」渲染的单条可审计计算记录 */
export interface FormulaAuditEntry {
  id: string;
  module: 'pension' | 'monteCarlo' | 'pillar3' | 'shock' | 'report';
  title: string;
  /** KaTeX / LaTeX 数学表达式 */
  expressionLatex: string;
  /** 面向普通用户的中文白话公式 */
  plainFormula: string;
  /** 代入本次计算的关键参数键值（不含敏感身份信息） */
  inputsUsed: Record<string, number | string | boolean>;
  resultValue: number | string;
  unit: string;
  basis?: DisplayBasis;
  /** 政策文件/公开统计来源说明 */
  policySource?: string;
  note?: string;
}

// ============================================================================
// 1. 模块 1：中国职工养老金与非线性职业路径 (`pensionEngine`)
// ============================================================================

export type Gender = 'male' | 'female';

/**
 * 2025 延迟退休改革下的三类法定队列：
 * - male: 男职工（原60 -> 渐进至63）
 * - female_55: 女管理/专业技术岗（原55 -> 渐进至58）
 * - female_50: 女生产操作/工勤岗（原50 -> 渐进至55）
 */
export type StatutoryCohort = 'male' | 'female_55' | 'female_50';

export type RetirementChoiceMode =
  | 'statutory'        // 按新法定退休年龄退休
  | 'flexible_early'   // 弹性提前退休（最多提前3年，不低于原法定退休年龄）
  | 'flexible_delay';  // 弹性延迟退休（最多延迟3年）

export type CareerEventType =
  | 'unemployment_gap'    // 失业/Gap Year 断缴空窗期
  | 'flexible_employment' // 转灵活就业（全额20%自费，8%进个人账户）
  | 'salary_change';      // 职场薪资/缴费基数跃迁或降薪

export interface CareerTimelineEvent {
  id: string;
  type: CareerEventType;
  /** 事件起始年龄（含，整数周岁） */
  startAge: number;
  /** 持续整年数（>= 1） */
  durationYears: number;
  /**
   * 仅 flexible_employment / salary_change 使用：
   * 缴费基数占当年社平工资比例（法定范围 0.6 ~ 3.0）
   */
  contributionIndex?: number;
  /**
   * 仅 salary_change / flexible_employment 使用：
   * 事件期间年税后收入占原基准年收入的比例（用于现金流联动，默认：断缴=0，灵活就业=0.7）
   */
  incomeMultiplier?: number;
  label?: string;
}

/** 达到目标退休年龄但累计缴费年限不足时的处理策略 */
export type ContributionShortfallStrategy =
  | 'strict_ineligible'     // 严格按《社会保险法》判为暂不可按月领取（月养老金=0）
  | 'extend_contribution';  // 延缴至满足最低缴费年限后开始按月领取（自动顺延起领年龄与计发月数）

export interface PensionInput {
  baseYear: number;                  // 测算基准年（如 2026）
  birthYear: number;                 // 出生年份（如 1996）
  birthMonth: number;                // 出生月份 1..12（用于精确映射 2025 延迟退休表）
  currentAge: number;                // 当前周岁
  cohort: StatutoryCohort;           // 法定退休队列
  retirementChoice: {
    mode: RetirementChoiceMode;
    /** 提前或延迟月数（0..36，仅 flexible_early / flexible_delay 生效） */
    offsetMonths?: number;
  };
  /** 截至测算基准年已累计实际缴费年数（支持小数，如 4.5 年） */
  pastContributionYears: number;
  /** 历史平均缴费指数（0.6..3.0，默认 1.0） */
  pastAvgContributionIndex: number;
  /** 截至测算基准年个人账户现有储存额（元） */
  currentPersonalAccountBalance: number;
  /** 基准年当地上年度全口径社平月工资（元，如 10,000） */
  localSocialAvgMonthlyWage: number;
  /** 正常在职期间默认缴费指数（0.6..3.0，如 1.2） */
  defaultContributionIndex: number;
  /** 非线性职业事件列表 */
  careerEvents: CareerTimelineEvent[];
  /** 动态宏观与政策参数覆盖（未传则取 policyParams 默认值） */
  assumptions?: {
    cpiRate?: number;                     // 基准年化通胀率（默认 0.025）
    socialWageRealGrowth?: number;        // 社平工资年化实际增速（默认 0.02）
    accountInterestRateNominal?: number;  // 个人账户名义记账利率（默认 0.025）
    basicPensionDecayFactor?: number;     // 未来基础养老金替代率衰减系数（默认 1.0，压力档 0.85/0.70）
    postRetirementRealGrowth?: number;    // 退休后养老金相对通胀的实际年增速（默认 0.0）
    realDiscountRate?: number;            // 计算终身养老金 NPV 的实际折现率（默认 0.02）
    targetLifeExpectancy?: number;        // NPV 计算截止年龄（默认 85）
    shortfallStrategy?: ContributionShortfallStrategy; // 默认 'strict_ineligible'
  };
}

export interface RetirementEligibilityResult {
  /** 法定退休年龄（月数） */
  statutoryRetirementAgeMonths: number;
  statutoryRetirementYear: number;
  /** 经合规钳位后的目标退休年龄（月数及年份） */
  targetRetirementAgeMonths: number;
  targetRetirementYear: number;
  /** 实际开始领取养老金的周岁（若采用 extend_contribution 可能晚于 targetRetirementAge） */
  effectiveClaimAge: number;
  /** 《暂行办法》第七条映射的最低缴费年限要求（年） */
  requiredMinYears: number;
  /** 截至目标退休时累计缴费年限（年） */
  accumulatedYearsAtTarget: number;
  /** 最终起领时累计缴费年限（年） */
  finalAccumulatedYears: number;
  isEligibleAtTargetAge: boolean;
  canReceiveMonthlyPension: boolean;
  shortfallYears: number;
  divisorMonths: number;
  eligibilityReason: string;
}

export interface PensionYearRecord {
  age: number;
  year: number;
  status: 'employed' | 'flexible' | 'gap' | 'extended_contribution' | 'retired';
  contributionIndex: number;
  /** 该年份相对基准年收入的收入乘数（在职=1，断缴=0，灵活就业默认=0.7，退休=0），供蒙特卡洛直接复用 */
  incomeMultiplier: number;
  /** 当年个人自付社保现金流出（在职 8% / 灵活就业 20% / 断缴 0%） */
  personalOutflow: MonetaryPair;
  /** 当年记入个人账户金额（8% × 缴费基数） */
  creditedToAccount: MonetaryPair;
  /** 年末个人账户累计余额 */
  personalAccountBalanceEnd: MonetaryPair;
  /** 当年领取的年度养老金总额（退休前为 0） */
  annualPensionBenefit: MonetaryPair;
}

export interface PensionBaselineDelta {
  baselineFirstMonthPensionReal: number;
  deltaFirstMonthPensionReal: number;
  baselineLifetimeNpvReal: number;
  deltaLifetimeNpvReal: number;
  baselineBreakevenAge: number | null;
  deltaBreakevenAge: number | null;
}

export interface PensionResult {
  eligibility: RetirementEligibilityResult;
  averageContributionIndex: number;
  /** 首月养老金拆分（基础 + 个人账户） */
  firstMonthPension: {
    basic: MonetaryPair;
    personalAccount: MonetaryPair;
    total: MonetaryPair;
  };
  /** 退休期 [effectiveClaimAge, targetLifeExpectancy] 月均养老金 */
  averageMonthlyPension: MonetaryPair;
  /** 终身养老金净现值（real 折现至 baseYear；nominal 为折算至起领年份的现值） */
  lifetimePensionNpv: MonetaryPair;
  /** 累计个人自付养老保险总成本（含期初个人账户余额参考与未来在职8%/灵活就业20%现金流出） */
  totalPersonalContribution: MonetaryPair;
  /** 现值口径回本年龄（累计实领养老金现值 >= 累计个人自付现值；未回本则 null） */
  breakevenAge: number | null;
  /** 对比“无断缴/无灵活就业/按法定退休”基准线的差值 */
  baselineComparison: PensionBaselineDelta;
  timeline: PensionYearRecord[];
  formulaAudit: FormulaAuditEntry[];
}

// ============================================================================
// 2. 模块 3：第三支柱（个人养老金）节税精算器 (`pillar3Engine`)
// ============================================================================

export type MarginalTaxRate = 0 | 0.03 | 0.10 | 0.20 | 0.25 | 0.30 | 0.35 | 0.45;

export interface Pillar3Input {
  /** 年度缴存额（元，法定上限 12,000，引擎自动钳位并记录告警） */
  annualContribution: number;
  /** 当前个人综合所得边际税率 */
  marginalTaxRate: MarginalTaxRate;
  /** 预计持有/累计缴存年限（年，>= 1） */
  holdingYears: number;
  /** 个人养老金账户预期年化名义收益率（如 0.035） */
  pillar3AnnualReturn: number;
  /** 场外自由定投预期年化名义收益率（如 0.055） */
  freeMarketAnnualReturn: number;
  /** 基准通胀率（用于计算现值购买力，默认 0.025） */
  inflationRate?: number;
  /** 领取期个税税率（默认法定 0.03） */
  withdrawalTaxRate?: number;
  /** 场外退出税负（中国个人公募/A股现行 0，预留参数默认 0） */
  freeMarketExitTaxRate?: number;
  /** 可选流动性锁定折价率（默认 0，用于量化长期锁定的主观机会成本） */
  liquidityPenaltyRate?: number;
}

export interface Pillar3Result {
  effectiveAnnualContribution: number;
  cappedWarning: boolean;
  /** 等额税后现金投入口径：每年实际掏出的税后成本 C*(1-τ) */
  annualAfterTaxOutlay: number;
  /** 每年当期节税红利 C*τ */
  annualTaxSaved: number;
  /** 累计当期节税总额（名义） */
  totalTaxSavedNominal: number;
  /** 退休领取期扣缴的 3% 个人所得税（名义） */
  withdrawalTaxPaidNominal: number;
  /** 路径 A：个人养老金税后终值 */
  pillar3AfterTaxTerminal: MonetaryPair;
  /** 路径 B：等额税后资金场外自由定投终值 */
  freeMarketAfterTaxTerminal: MonetaryPair;
  /** 净收益差额（路径 A - 路径 B，>0 表示个人养老金更优） */
  netAdvantage: MonetaryPair;
  /** 在给定场外收益率 r_f 下，个人养老金账户需达到的最低盈亏平衡年化收益率 */
  breakevenPillar3Return: number;
  /** 在给定个人养老金收益率 r_p 下，场外定投超过该收益率则个人养老金不划算 */
  breakevenFreeMarketReturn: number;
  /** 是否建议缴满 12,000 元（严格基于数学盈亏平衡与流动性说明，不含产品推荐） */
  isWorthMaxingOut: boolean;
  verdictSummary: string;
  formulaAudit: FormulaAuditEntry[];
}

// ============================================================================
// 3. 模块 4：负债端风控卡牌（健康与家庭冲击）(`shockEngine`)
// ============================================================================

export type MedicalInsuranceType = 'employee' | 'resident' | 'none';
export type HealthHedgeTier = 'none' | 'huiminbao' | 'million_medical';

export interface HealthShockConfig {
  enabled: boolean;
  /** 健康预期寿命（岁，默认 70） */
  healthyLifeExpectancy: number;
  /** 带病/失能起始基准年龄（岁，默认 76） */
  disabilityStartAge: number;
  /** 失能持续年数（默认 10；若持续至 maxAge 可设大值） */
  disabilityDurationYears: number;
  /** 护工与医疗人力年化通胀率（独立于普通 CPI，默认 0.05） */
  careInflationRate: number;
  /** 基准年化失能护工照护费用（现值，元/年，默认 72,000） */
  annualNursingCareCostReal: number;
  /** 带病期基础年度自付医疗费（现值，元/年，默认 15,000） */
  annualBaseMedicalOopReal: number;
  /** 退休后可能发生的一次性重大疾病冲击（现值总额，默认 250,000） */
  majorIllnessBaseCostReal: number;
  /** 重大疾病年化触发概率（60岁后随机触发或确定性期望，默认 0.025/年） */
  majorIllnessAnnualProb: number;
  /** 对冲开关 */
  hedges: {
    /** 百万医疗险 / 惠民保档位 */
    medicalInsuranceTier: HealthHedgeTier;
    /** 是否配置长期护理对冲（如长护险/护理保障） */
    hasLongTermCareHedge: boolean;
    /** 健康习惯干预推迟失能起始年龄的年数（0..6，默认 0） */
    healthHabitDelayYears: number;
  };
}

export interface ParentProfile {
  id: string;
  label: string;
  currentAge: number;
  expectedLifespan: number;              // 默认 85
  medicalInsuranceType: MedicalInsuranceType;
  /** 父母养老金自给率（0..1，如 0.6 表示 40% 生活费需子女补贴） */
  pensionSelfSufficiencyRatio: number;
  /** 父母月均基础生活费（现值，元/月，默认 3,000） */
  monthlyLivingCostReal: number;
  /** 是否配置商业医疗/防癌险 */
  hasCommercialInsurance: boolean;
  /** 分摊赡养与医疗费用的子女人数（独生子女 = 1） */
  siblingShareCount: number;
  /** 父母进入高照护/失能阶段的年龄（默认 78） */
  careStartAge: number;
  /** 父母失能照护持续年数（默认 5） */
  careDurationYears: number;
  /** 父母失能期年均护工总费用（现值，元/年，默认 60,000） */
  annualCareCostReal: number;
  /** 父母高龄阶段一次性重大医疗事件总费用（现值，未报销前，默认 300,000） */
  majorMedicalGrossCostReal: number;
  /** 父母重大医疗事件预期发生年龄（默认 77，对应子女中年 45–55 岁） */
  majorMedicalExpectedAge: number;
}

export interface ParentShockConfig {
  enabled: boolean;
  parents: ParentProfile[];
  /** 父母医疗/照护费用同样受护工医疗通胀驱动（默认复用 careInflationRate） */
  careInflationRate?: number;
}

export interface ShockYearCashflow {
  age: number;
  year: number;
  selfMedicalAndCareReal: number;
  selfMedicalAndCareNominal: number;
  selfHedgePremiumReal: number;
  selfHedgePremiumNominal: number;
  parentSupportReal: number;
  parentSupportNominal: number;
  parentMedicalAndCareReal: number;
  parentMedicalAndCareNominal: number;
  totalShockOutflow: MonetaryPair;
  triggeredEvents: string[];
}

export interface ShockScheduleSummary {
  timeline: ShockYearCashflow[];
  totalSelfHealthOutflow: MonetaryPair;
  totalParentShockOutflow: MonetaryPair;
  peakShockAge: number | null;
  peakShockAmountReal: number;
  effectiveDisabilityStartAge: number;
  formulaAudit: FormulaAuditEntry[];
}

// ============================================================================
// 4. 模块 2：蒙特卡洛压力测试沙盘 (`monteCarloEngine`)
// ============================================================================

/** 显性化退休前后顺序风险（SoRR）的压力情景叠加 */
export interface SequenceRiskOverlay {
  enabled: boolean;
  /** 相对退休年龄的起始偏移（如 -1 表示退休前 1 年起，0 表示退休当年起） */
  startOffsetFromRetirement: number;
  /** 连续熊市每年的强制名义收益率覆盖（如 [-0.20, -0.15, -0.10]） */
  forcedAnnualNominalReturns: number[];
}

export interface MonteCarloInput {
  baseYear: number;
  currentAge: number;
  retirementAge: number;
  /** 模拟终止年龄（默认 95） */
  maxAge: number;
  /** 模拟次数（默认 1000） */
  iterations: number;
  /** 确定性随机种子（默认 20260101） */
  seed: number;

  /** 个人初始财务状况（基准年现值，元） */
  initialLiquidAssets: number;
  /** 在职基准税后年收入（元/年，随收入实际增速演进） */
  annualPostTaxIncomeReal: number;
  /** 收入实际年增速（默认 0.015） */
  incomeRealGrowthRate: number;
  /** 在职期年度基础生活开支（现值，元/年） */
  workingAnnualExpenseReal: number;
  /** 退休期年度基础生活开支（现值，元/年，不含失能护工与父母冲击） */
  retirementAnnualExpenseReal: number;

  /** 市场与通胀波动假设 */
  marketAssumptions: {
    inflationMean: number;                 // 默认 0.025
    inflationStdDev: number;               // 默认 0.015
    portfolioNominalReturnMean: number;    // 默认 0.055
    portfolioNominalReturnStdDev: number;  // 默认 0.12
  };

  /** 来自模块 1 的养老金逐年现金流（含缴费支出与退休后领取） */
  pensionResult: PensionResult;
  /** 可选：来自模块 3 的第三支柱配置（启用则计入在职税后现金支出与退休解锁） */
  pillar3Input?: Pillar3Input;
  /** 来自模块 4 的健康与父母冲击配置 */
  healthShock: HealthShockConfig;
  parentShock: ParentShockConfig;
  /** 可选：显性化收益率顺序风险（SoRR）的连续熊市叠加 */
  sequenceRiskOverlay?: SequenceRiskOverlay;
  /** Phase 2 预留：养老地理套利调整系数（Phase 1 未传则不生效） */
  geoArbitrage?: GeoArbitrageConfig;
}

export interface PercentileBand {
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  mean: number;
}

export interface WealthTrajectoryPoint {
  age: number;
  year: number;
  real: PercentileBand;
  nominal: PercentileBand;
}

export interface RuinedAgeBin {
  age: number;
  count: number;
  probability: number;
  cumulativeProbability: number;
}

export interface MonteCarloResult {
  iterations: number;
  seed: number;
  maxAge: number;
  survivalProbabilities: {
    age85: number;
    age90: number;
    age95: number;
    targetMaxAge: number;
  };
  trajectories: WealthTrajectoryPoint[];
  ruinedAgeDistribution: {
    ruinedCount: number;
    ruinProbability: number;
    medianRuinedAge: number | null;
    earliestRuinedAge: number | null;
    bins: RuinedAgeBin[];
  };
  /** 顺序风险专项诊断：退休窗口5年实际收益率最差十分位 vs 其余路径的破产率对比 */
  sequenceRiskDiagnostics: {
    worstDecileEarlyReturnRuinProb: number;
    otherPathsRuinProb: number;
    sorrAmplificationRatio: number;
    overlayApplied: boolean;
  };
  terminalWealth: {
    real: PercentileBand;
    nominal: PercentileBand;
  };
  formulaAudit: FormulaAuditEntry[];
}

// ============================================================================
// 5. 模块 5：诊断与“养老生存战力报告”生成器 (`reportEngine`)
// ============================================================================

export type SurvivalGrade = 'S' | 'A' | 'B+' | 'B-' | 'C' | 'D';

export type RiskFactorId =
  | 'care_inflation'
  | 'health_disability_shock'
  | 'parent_shock'
  | 'career_disruption'
  | 'sequence_risk_volatility'
  | 'pension_decay';

export interface RiskAttributionItem {
  factorId: RiskFactorId;
  label: string;
  /** 移除该风险因子后的存活率提升百分点（0..1） */
  survivalGainWhenAblated: number;
  /** 移除该风险因子后的 P50 终值现值增量（元） */
  p50TerminalWealthGainReal: number;
  /** 该风险集中击穿防线的典型年龄 */
  criticalAge: number | null;
  explanation: string;
}

export type LeverId =
  | 'delay_retirement_2y'
  | 'increase_savings_5pct'
  | 'enable_health_hedge'
  | 'boost_real_return_1pct';

export interface SensitivityLeverResult {
  leverId: LeverId;
  label: string;
  description: string;
  baselineSurvivalProb: number;
  newSurvivalProb: number;
  survivalProbabilityDelta: number;
  p50TerminalWealthDeltaReal: number;
  /** 是否具备可行空间（例如已开启最高档健康对冲时标记为 false） */
  applicable: boolean;
}

export interface SurvivalReportResult {
  grade: SurvivalGrade;
  gradeLabel: string;
  gradeRationale: string;
  headlineSurvivalProb: number;
  topRiskTrigger: RiskAttributionItem | null;
  riskAttributions: RiskAttributionItem[];
  /** 全部 4 条杠杆的边际敏感度明细 */
  allLevers: SensitivityLeverResult[];
  /** 按存活率提升幅度排序的前 2 条量化破局建议 */
  topRecommendations: SensitivityLeverResult[];
  formulaAudit: FormulaAuditEntry[];
}

// ============================================================================
// 5b. 顶层沙盘编排契约 (`sandboxRunner`)
// ============================================================================

export interface SandboxInput {
  pensionInput: PensionInput;
  pillar3Input?: Pillar3Input;
  healthShock: HealthShockConfig;
  parentShock: ParentShockConfig;
  maxAge?: number;
  iterations?: number;
  seed?: number;
  initialLiquidAssets: number;
  annualPostTaxIncomeReal: number;
  incomeRealGrowthRate: number;
  workingAnnualExpenseReal: number;
  retirementAnnualExpenseReal: number;
  marketAssumptions: MonteCarloInput['marketAssumptions'];
  sequenceRiskOverlay?: SequenceRiskOverlay;
  /** Phase 2 预留：养老地理套利配置 */
  geoArbitrage?: GeoArbitrageConfig;
}

export interface SandboxOutput {
  pensionResult: PensionResult;
  pillar3Result: Pillar3Result | null;
  shockSummary: ShockScheduleSummary;
  monteCarloResult: MonteCarloResult;
  reportResult: SurvivalReportResult;
  formulaAudit: FormulaAuditEntry[];
}

// ============================================================================
// 6. Phase 2 预留扩展契约（本次仅定义数据结构与接口，不写完整实现）
// ============================================================================

/** Phase 2.1：养老地理套利城市画像 */
export interface GeoCityProfile {
  cityId: string;
  cityName: string;
  province: string;
  tier: 'tier1' | 'new_tier1' | 'tier2' | 'livable_small';
  /** 相对当前工作城市的生活成本指数（如 0.58 表示生活成本为一线城市的 58%） */
  costOfLivingIndex: number;
  /** 地方护工人力成本指数（相对基准城市） */
  caregiverWageIndex: number;
  /** 三甲医疗可达性综合评分（0..100） */
  tertiaryHospitalAccessScore: number;
  /** 异地就医直接结算与医保报销折损系数（0.7..1.0） */
  medicalPortabilityFactor: number;
  climateTag?: string;
}

export interface GeoArbitrageConfig {
  enabled: boolean;
  workCityId: string;
  retireCityId: string;
  /** 启动跨城迁移的年龄（通常等于退休年龄） */
  relocationAge: number;
  /** 一次性安家/购房或租房押金迁移成本（现值，元） */
  relocationOneOffCostReal: number;
  /** 退休城市覆盖画像（支持自定义或查表） */
  retireCityProfile?: GeoCityProfile;
}

export interface GeoArbitrageResult {
  annualExpenseSavedReal: number;
  /** 按 4% 安全提取率等效换算的 FIRE 启动本金缩减量（现值，元） */
  fireCapitalReductionReal: number;
  survivalProbabilityDelta: number;
  medicalAccessDeltaScore: number;
}

/** Phase 2.2：情景剧本式理财排雷引擎（状态机/决策树 Schema） */
export type AllocationArchetype =
  | 'defensive_bond_cash'       // 现金+利率债防守型（低波动、低实际收益）
  | 'balanced_global_index'     // 宽基指数+固收再平衡型（中波动、长期复利）
  | 'high_volatility_equity'    // 高弹性权益进攻型（高波动、顺序风险敏感）
  | 'illiquid_high_yield_trap'; // 高息非标/保本幻觉排雷项（尾部违约风险）

export interface ScenarioChoice {
  choiceId: string;
  label: string;
  archetype: AllocationArchetype;
  /** 对下一回合资产组合收益与波动、流动性的修正系数 */
  returnModifier: number;
  volatilityModifier: number;
  liquidityLockYears?: number;
  tailDefaultProbability?: number;
  educationalNote: string;
}

export interface ScenarioNode {
  nodeId: string;
  roundIndex: number;
  age: number;
  macroEventTitle: string;
  macroEventNarrative: string;
  macroShock: {
    inflationDelta: number;
    equityReturnShock: number;
    bondReturnShock: number;
    incomeShockMultiplier: number;
  };
  choices: ScenarioChoice[];
  nextNodeByChoiceId: Record<string, string | null>;
}

export interface ScenarioScriptSchema {
  scriptId: string;
  version: string;
  title: string;
  description: string;
  initialNodeId: string;
  nodes: Record<string, ScenarioNode>;
}
