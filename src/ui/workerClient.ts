import { runSandbox } from '../engine';
import type { SandboxInput, SandboxOutput } from '../engine';
import type { WorkerRequest, WorkerResponse } from '../workers/simulation.worker';

export interface SimulationRunMeta {
  output: SandboxOutput;
  elapsedMs: number;
  viaWorker: boolean;
}

export interface SandboxRunnerClient {
  run: (input: SandboxInput) => Promise<SimulationRunMeta>;
  dispose: () => void;
}

/**
 * 封装浏览器 Web Worker 通信（自动丢弃过期 requestId），
 * 当环境不支持 Worker 或初始化受限时平滑回退至主线程同步执行。
 */
export function createSandboxRunnerClient(): SandboxRunnerClient {
  let latestRequestId = 0;
  let worker: Worker | null = null;
  const pending = new Map<
    number,
    {
      resolve: (meta: SimulationRunMeta) => void;
      reject: (err: Error) => void;
    }
  >();

  const initWorker = (): Worker | null => {
    if (typeof Worker === 'undefined') return null;
    try {
      const instance = new Worker(
        new URL('../workers/simulation.worker.ts', import.meta.url),
        { type: 'module' },
      );
      instance.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        const entry = pending.get(msg.requestId);
        if (!entry) return;
        pending.delete(msg.requestId);

        if (msg.requestId !== latestRequestId) {
          return;
        }
        if (msg.error || !msg.output) {
          entry.reject(new Error(msg.error ?? 'Worker 未返回有效测算结果'));
        } else {
          entry.resolve({
            output: msg.output,
            elapsedMs: msg.elapsedMs ?? 0,
            viaWorker: true,
          });
        }
      };
      instance.onerror = () => {
        // Worker 异常时降级至主线程
        worker?.terminate();
        worker = null;
        for (const [, entry] of pending) {
          entry.reject(new Error('Web Worker 初始化或执行异常，已降级为主线程模式'));
        }
        pending.clear();
      };
      return instance;
    } catch {
      return null;
    }
  };

  worker = initWorker();

  const runDirect = (input: SandboxInput): SimulationRunMeta => {
    const startedAt = performance.now();
    const output = runSandbox(input);
    const elapsedMs = performance.now() - startedAt;
    return { output, elapsedMs, viaWorker: false };
  };

  return {
    run(input: SandboxInput): Promise<SimulationRunMeta> {
      const requestId = ++latestRequestId;
      // 清理过期挂起记录，确保仅最新一次参数计算生效
      for (const id of pending.keys()) {
        if (id < requestId) pending.delete(id);
      }

      if (!worker) {
        return new Promise((resolve, reject) => {
          try {
            resolve(runDirect(input));
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      }

      return new Promise((resolve, reject) => {
        pending.set(requestId, { resolve, reject });
        const payload: WorkerRequest = { requestId, input };
        try {
          worker!.postMessage(payload);
        } catch {
          pending.delete(requestId);
          worker?.terminate();
          worker = null;
          try {
            resolve(runDirect(input));
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        }
      });
    },
    dispose() {
      worker?.terminate();
      worker = null;
      pending.clear();
    },
  };
}
