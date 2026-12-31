import './ui/styles/main.css';
import type { DisplayBasis, SandboxInput, SandboxOutput } from './engine';
import { renderAnalyticsView } from './ui/components/analyticsView';
import { renderControlPanel } from './ui/components/controlPanel';
import { createFormulaDrawer } from './ui/components/formulaDrawer';
import { ICONS } from './ui/icons';
import {
  SCENARIO_PRESETS,
  cloneSandboxInput,
  parseScenarioJson,
  serializeScenario,
  type ScenarioPresetId,
} from './ui/presets';
import { createSandboxRunnerClient } from './ui/workerClient';

const STORAGE_DRAFT_KEY = 'genz-retire-lab:draft-v1';
const STORAGE_THEME_KEY = 'genz-retire-lab:theme';

function loadInitialTheme(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem(STORAGE_THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // 隐私模式禁用 localStorage 时回退默认深色
  }
  return 'dark';
}

function loadInitialInput(): { input: SandboxInput; presetId: ScenarioPresetId | null } {
  try {
    const raw = localStorage.getItem(STORAGE_DRAFT_KEY);
    if (raw) {
      const parsed = parseScenarioJson(raw);
      if (parsed.ok) {
        return { input: parsed.input, presetId: null };
      }
    }
  } catch {
    // 忽略异常草稿
  }
  return {
    input: SCENARIO_PRESETS[0].createInput(),
    presetId: SCENARIO_PRESETS[0].id,
  };
}

function mountApp(): void {
  const root = document.querySelector<HTMLElement>('#app');
  if (!root) return;

  let theme = loadInitialTheme();
  document.documentElement.setAttribute('data-theme', theme);

  const init = loadInitialInput();
  let currentInput = init.input;
  let activePresetId: ScenarioPresetId | null = init.presetId;
  let basis: DisplayBasis = 'real';
  let latestOutput: SandboxOutput | null = null;
  let debounceTimer: number | null = null;
  let toastTimer: number | null = null;

  const runner = createSandboxRunnerClient();
  const drawer = createFormulaDrawer();

  root.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark">${ICONS.shield}</div>
        <div>
          <h1 class="brand-title">Z世代养老战略规划局</h1>
          <div class="brand-sub">${ICONS.lock} <span>genz-retire-lab · <span class="hide-xs">纯浏览器</span>本地计算 · 零数据上传</span></div>
        </div>
      </div>
      <div class="topbar-actions">
        <div class="segmented" role="group" aria-label="金额展示口径">
          <button type="button" class="segmented-btn" id="btn-basis-real" aria-pressed="true">现值购买力</button>
          <button type="button" class="segmented-btn" id="btn-basis-nominal" aria-pressed="false">名义金额</button>
        </div>
        <button type="button" class="btn btn-primary" id="btn-open-formula">${ICONS.book} 公式透明面板</button>
        <button type="button" class="btn" id="btn-export-json" title="导出当前沙盘参数 JSON">${ICONS.download} 导出</button>
        <button type="button" class="btn" id="btn-import-json" title="导入本地沙盘参数 JSON">${ICONS.upload} 导入</button>
        <input type="file" id="input-import-file" accept="application/json,.json" class="sr-only" aria-label="选择要导入的 JSON 配置文件" />
        <button type="button" class="btn btn-icon" id="btn-toggle-theme" aria-label="切换深浅主题">${theme === 'dark' ? ICONS.sun : ICONS.moon}</button>
      </div>
    </header>

    <div class="preset-bar" role="region" aria-label="典型人生情景预设">
      <div class="preset-group" id="preset-buttons">
        <span class="preset-label">情景预设</span>
        ${SCENARIO_PRESETS.map(
          (preset) =>
            `<button type="button" class="preset-btn" data-preset="${preset.id}" aria-pressed="${activePresetId === preset.id}" title="${preset.subtitle}">${preset.title}</button>`,
        ).join('')}
      </div>
      <div class="run-status" id="run-status" aria-live="polite">
        <span class="status-dot is-busy" id="status-dot"></span>
        <span id="status-text">正在初始化精算沙盘...</span>
      </div>
    </div>

    <div id="error-banner-slot"></div>

    <main class="workspace">
      <aside class="sidebar" id="control-panel" aria-label="沙盘参数配置"></aside>
      <div class="analytics" id="analytics-view" aria-live="polite">
        <div class="card empty-state">正在执行本地蒙特卡洛压力测试...</div>
      </div>
    </main>

    <footer class="site-footer">
      <span>定位声明：本工具仅作个人养老财务科普与压力测试推演，严禁用于推荐具体金融产品、基金、股票或保险标的。</span>
      <span>部署模式：Cloudflare Workers Static Assets · CSP <code>connect-src 'none'</code></span>
    </footer>
  `;

  const controlEl = root.querySelector<HTMLElement>('#control-panel')!;
  const analyticsEl = root.querySelector<HTMLElement>('#analytics-view')!;
  const statusDot = root.querySelector<HTMLElement>('#status-dot')!;
  const statusText = root.querySelector<HTMLElement>('#status-text')!;
  const errorSlot = root.querySelector<HTMLElement>('#error-banner-slot')!;
  const btnBasisReal = root.querySelector<HTMLButtonElement>('#btn-basis-real')!;
  const btnBasisNominal = root.querySelector<HTMLButtonElement>('#btn-basis-nominal')!;
  const btnTheme = root.querySelector<HTMLButtonElement>('#btn-toggle-theme')!;
  const importInput = root.querySelector<HTMLInputElement>('#input-import-file')!;

  const showToast = (msg: string) => {
    document.querySelectorAll('.toast').forEach((n) => n.remove());
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.textContent = msg;
    document.body.appendChild(toast);
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.remove(), 2600);
  };

  const showError = (msg: string | null) => {
    if (!msg) {
      errorSlot.innerHTML = '';
      return;
    }
    errorSlot.innerHTML = `
      <div class="alert-banner" role="alert">
        <span>${msg}</span>
        <button type="button" class="btn btn-sm" id="btn-dismiss-err">关闭</button>
      </div>
    `;
    errorSlot.querySelector('#btn-dismiss-err')?.addEventListener('click', () => {
      errorSlot.innerHTML = '';
    });
  };

  const syncPresetButtons = () => {
    root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.preset === activePresetId));
    });
  };

  const persistDraft = () => {
    try {
      localStorage.setItem(STORAGE_DRAFT_KEY, serializeScenario(currentInput));
    } catch {
      // 忽略存储配额限制
    }
  };

  const renderAnalytics = () => {
    if (!latestOutput) return;
    renderAnalyticsView(analyticsEl, {
      output: latestOutput,
      basis,
      onOpenFormulaDrawer: () => {
        if (latestOutput) drawer.open(latestOutput.formulaAudit);
      },
    });
  };

  const executeSimulation = async () => {
    statusDot.classList.add('is-busy');
    statusText.textContent = '本地测算中...';
    showError(null);
    try {
      const meta = await runner.run(cloneSandboxInput(currentInput));
      latestOutput = meta.output;
      renderAnalytics();
      statusDot.classList.remove('is-busy');
      const engineMode = meta.viaWorker ? 'Web Worker' : '主线程';
      statusText.textContent = `本地计算耗时 ${meta.elapsedMs.toFixed(0)} ms · ${engineMode} · 零数据上传`;
    } catch (err) {
      statusDot.classList.remove('is-busy');
      statusText.textContent = '测算失败';
      const msg = err instanceof Error ? err.message : String(err);
      showError(`测算异常：${msg}`);
    }
  };

  const scheduleSimulation = (immediate: boolean) => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (immediate) {
      void executeSimulation();
    } else {
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void executeSimulation();
      }, 120);
    }
  };

  const mountControlPanel = () => {
    renderControlPanel(controlEl, currentInput, {
      onChange(nextInput, immediate) {
        currentInput = nextInput;
        activePresetId = null;
        syncPresetButtons();
        persistDraft();
        if (immediate) {
          mountControlPanel();
        }
        scheduleSimulation(immediate);
      },
    });
  };

  // 事件绑定：口径切换
  const setBasis = (next: DisplayBasis) => {
    basis = next;
    btnBasisReal.setAttribute('aria-pressed', String(next === 'real'));
    btnBasisNominal.setAttribute('aria-pressed', String(next === 'nominal'));
    renderAnalytics();
  };
  btnBasisReal.addEventListener('click', () => setBasis('real'));
  btnBasisNominal.addEventListener('click', () => setBasis('nominal'));

  // 公式透明面板
  root.querySelector('#btn-open-formula')?.addEventListener('click', () => {
    if (latestOutput) drawer.open(latestOutput.formulaAudit);
  });

  // 主题切换
  btnTheme.addEventListener('click', () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    btnTheme.innerHTML = theme === 'dark' ? ICONS.sun : ICONS.moon;
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {
      // 忽略
    }
  });

  // 情景预设
  root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.preset as ScenarioPresetId;
      const preset = SCENARIO_PRESETS.find((p) => p.id === id);
      if (!preset) return;
      activePresetId = id;
      currentInput = preset.createInput();
      syncPresetButtons();
      persistDraft();
      mountControlPanel();
      scheduleSimulation(true);
      showToast(`已切换情景：${preset.title}`);
    });
  });

  // JSON 导出
  root.querySelector('#btn-export-json')?.addEventListener('click', () => {
    const json = serializeScenario(currentInput);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `genz-retire-scenario-${currentInput.pensionInput.baseYear}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast('已导出本地 JSON 配置文件');
  });

  // JSON 导入
  root.querySelector('#btn-import-json')?.addEventListener('click', () => {
    importInput.click();
  });

  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    const text = await file.text();
    const parsed = parseScenarioJson(text);
    if (!parsed.ok) {
      showError(parsed.error);
      return;
    }
    currentInput = parsed.input;
    activePresetId = null;
    syncPresetButtons();
    persistDraft();
    mountControlPanel();
    scheduleSimulation(true);
    showToast('已成功导入本地配置');
  });

  // 初始化挂载与首次测算
  mountControlPanel();
  void executeSimulation();

  window.addEventListener('beforeunload', () => {
    runner.dispose();
  });
}

mountApp();
