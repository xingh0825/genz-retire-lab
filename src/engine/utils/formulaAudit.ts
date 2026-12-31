import type { FormulaAuditEntry } from '../types';

/** 构造可审计公式记录，浅拷贝输入参数防止外部意外修改引擎审计快照 */
export function createAuditEntry(entry: FormulaAuditEntry): FormulaAuditEntry {
  return {
    ...entry,
    inputsUsed: { ...entry.inputsUsed },
  };
}
