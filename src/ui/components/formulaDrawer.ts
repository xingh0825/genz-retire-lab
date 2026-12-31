import {
  EMPLOYEE_PENSION_PARAMS,
  POLICY_METADATA,
  SURVIVAL_GRADE_RULES,
  type FormulaAuditEntry,
} from '../../engine';
import { escapeHtml, formatPercent } from '../formatters';
import { ICONS } from '../icons';

const MODULE_LABELS: Record<FormulaAuditEntry['module'], string> = {
  pension: '模块 1 · 中国职工养老金与延迟退休',
  monteCarlo: '模块 2 · 蒙特卡洛压力测试与顺序风险',
  pillar3: '模块 3 · 第三支柱（个人养老金）节税精算',
  shock: '模块 4 · 负债端健康与父母冲击卡牌',
  report: '模块 5 · 生存评级与 CRN 消融归因',
};

const MODULE_ORDER: readonly FormulaAuditEntry['module'][] = [
  'pension',
  'monteCarlo',
  'pillar3',
  'shock',
  'report',
];

export interface FormulaDrawerController {
  element: HTMLDialogElement;
  open: (entries: FormulaAuditEntry[]) => void;
  close: () => void;
}

/**
 * 原生 <dialog> 侧滑「公式透明与政策审计面板」
 * 支持 Esc 关闭、背景点击关闭与完整公式/历史记账利率/评级阈值公开审计。
 */
export function createFormulaDrawer(): FormulaDrawerController {
  const dialog = document.createElement('dialog');
  dialog.className = 'drawer-dialog';
  dialog.id = 'formula-audit-drawer';
  dialog.setAttribute('aria-labelledby', 'formula-drawer-title');

  const renderContent = (entries: FormulaAuditEntry[]) => {
    const grouped = new Map<FormulaAuditEntry['module'], FormulaAuditEntry[]>();
    for (const mod of MODULE_ORDER) {
      grouped.set(mod, []);
    }
    for (const entry of entries) {
      grouped.get(entry.module)?.push(entry);
    }

    const groupsHtml = MODULE_ORDER.map((mod) => {
      const items = grouped.get(mod) ?? [];
      if (items.length === 0) return '';
      const cardsHtml = items
        .map((item) => {
          const chips = Object.entries(item.inputsUsed)
            .map(([k, v]) => `<span class="chip">${escapeHtml(k)}=${escapeHtml(String(v))}</span>`)
            .join('');
          return `
            <article class="audit-card">
              <div class="audit-head">
                <span class="audit-name">${escapeHtml(item.title)}</span>
                <span class="audit-result">${escapeHtml(String(item.resultValue))} ${escapeHtml(item.unit)}</span>
              </div>
              <div class="audit-expr">${escapeHtml(item.expressionLatex)}</div>
              <p class="audit-plain">${escapeHtml(item.plainFormula)}</p>
              <div class="chip-row">${chips}</div>
              ${item.policySource ? `<div class="audit-source">来源：${escapeHtml(item.policySource)}</div>` : ''}
              ${item.note ? `<div class="audit-source">说明：${escapeHtml(item.note)}</div>` : ''}
            </article>
          `;
        })
        .join('');
      return `<section><h3 class="audit-group-title">${MODULE_LABELS[mod]}</h3>${cardsHtml}</section>`;
    }).join('');

    const rateRows = Object.entries(EMPLOYEE_PENSION_PARAMS.historicalAccountInterestRates)
      .map(([year, rate]) => `<tr><td>${year} 年</td><td>${formatPercent(rate, 2)}</td></tr>`)
      .join('');

    const gradeRows = SURVIVAL_GRADE_RULES.map(
      (r) => `<tr>
        <td><strong>${r.grade}</strong></td>
        <td>≥ ${formatPercent(r.minSurvivalProb, 0)}${r.requirePositiveP10 ? ' 且 P10 &gt; 0' : ''}</td>
        <td class="text-col">${escapeHtml(r.label)}</td>
      </tr>`,
    ).join('');

    dialog.innerHTML = `
      <header class="drawer-header">
        <h2 class="drawer-title" id="formula-drawer-title">${ICONS.book} 公式透明与政策审计面板</h2>
        <button type="button" class="btn btn-icon" id="btn-close-drawer" aria-label="关闭公式透明面板">${ICONS.close}</button>
      </header>
      <div class="drawer-body">
        <div class="disclaimer-box">
          <strong>合规边界与隐私说明（参数版本 v${POLICY_METADATA.version}）：</strong><br />
          ${escapeHtml(POLICY_METADATA.disclaimer)}<br />
          全站启用严格 <code>connect-src 'none'</code> 内容安全策略，所有测算 100% 在本地浏览器内完成。
        </div>
        ${groupsHtml}
        <section>
          <h3 class="audit-group-title">参考：2016–2025 全国统一职工养老个人账户历史记账利率</h3>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>年度</th><th>公布记账利率</th></tr></thead>
              <tbody>${rateRows}</tbody>
            </table>
          </div>
        </section>
        <section>
          <h3 class="audit-group-title">公开评级规则表（SURVIVAL_GRADE_RULES）</h3>
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>评级</th><th>存活率门槛</th><th>含义说明</th></tr></thead>
              <tbody>${gradeRows}</tbody>
            </table>
          </div>
        </section>
      </div>
    `;

    dialog.querySelector('#btn-close-drawer')?.addEventListener('click', () => {
      dialog.close();
    });
  };

  // 点击背景遮罩关闭
  dialog.addEventListener('click', (ev) => {
    if (ev.target === dialog) {
      dialog.close();
    }
  });

  document.body.appendChild(dialog);

  return {
    element: dialog,
    open(entries: FormulaAuditEntry[]) {
      renderContent(entries);
      if (!dialog.open) {
        dialog.showModal();
      }
    },
    close() {
      if (dialog.open) {
        dialog.close();
      }
    },
  };
}
