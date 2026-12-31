import { describe, expect, it } from 'vitest';
import { runSandbox } from '../../src/engine';
import {
  escapeHtml,
  formatAgeMonths,
  formatPercent,
  formatWan,
  formatYuan,
} from '../../src/ui/formatters';
import {
  SCENARIO_PRESETS,
  parseScenarioJson,
  serializeScenario,
} from '../../src/ui/presets';

describe('UI presets — 4 类情景预设端到端可执行且语义区分清晰', () => {
  it('全部 4 个预设均能无 NaN/Infinity 通过 runSandbox 完整编排', () => {
    for (const preset of SCENARIO_PRESETS) {
      const out = runSandbox(preset.createInput());
      expect(Number.isFinite(out.reportResult.headlineSurvivalProb)).toBe(true);
      expect(Number.isFinite(out.pensionResult.firstMonthPension.total.real)).toBe(true);
      expect(Number.isFinite(out.monteCarloResult.terminalWealth.real.p50)).toBe(true);
      expect(out.formulaAudit.length).toBeGreaterThanOrEqual(8);
    }
  });

  it('特定情景预设准确触发对应的业务特征', () => {
    const gap = SCENARIO_PRESETS.find((p) => p.id === 'career_gap_flexible')!.createInput();
    const gapOut = runSandbox(gap);
    expect(gapOut.pensionResult.baselineComparison.deltaFirstMonthPensionReal).toBeLessThan(0);

    const parent = SCENARIO_PRESETS.find((p) => p.id === 'only_child_parent_shock')!.createInput();
    const parentOut = runSandbox(parent);
    expect(parentOut.shockSummary.totalParentShockOutflow.real).toBeGreaterThan(0);

    const bear = SCENARIO_PRESETS.find((p) => p.id === 'retirement_bear_sorr')!.createInput();
    const bearOut = runSandbox(bear);
    expect(bearOut.monteCarloResult.sequenceRiskDiagnostics.overlayApplied).toBe(true);
  });

  it('serializeScenario 与 parseScenarioJson 支持无损往返并拒绝损坏 JSON', () => {
    const original = SCENARIO_PRESETS[2].createInput();
    const json = serializeScenario(original);
    const parsed = parseScenarioJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.input.pensionInput.birthYear).toBe(original.pensionInput.birthYear);
      expect(parsed.input.parentShock.parents.length).toBe(2);
    }

    expect(parseScenarioJson('{broken').ok).toBe(false);
    expect(parseScenarioJson('{"foo":"bar"}').ok).toBe(false);
    expect(parseScenarioJson('null').ok).toBe(false);
  });
});

describe('UI formatters 与 HTML 安全转义', () => {
  it('正确格式化金额、万元、百分比、月龄与转义危险字符', () => {
    expect(formatYuan(12_480)).toBe('¥12,480');
    expect(formatYuan(-300)).toBe('-¥300');
    expect(formatYuan(500, true)).toBe('+¥500');

    expect(formatWan(125_000)).toBe('12.5万');
    expect(formatWan(-50_000)).toBe('-5.0万');
    expect(formatWan(20_000, 1, true)).toBe('+2.0万');

    expect(formatPercent(0.1234, 1)).toBe('12.3%');
    expect(formatPercent(-0.05, 1, true)).toBe('-5.0%');
    expect(formatPercent(0.05, 1, true)).toBe('+5.0%');

    expect(formatAgeMonths(63 * 12)).toBe('63岁');
    expect(formatAgeMonths(60 * 12 + 3)).toBe('60岁3个月');

    expect(escapeHtml('<img src=x onerror="alert(1)">')).toBe(
      '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;',
    );
  });
});
