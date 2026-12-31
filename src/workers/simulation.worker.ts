import { runSandbox } from '../engine';
import type { SandboxInput, SandboxOutput } from '../engine';

export interface WorkerRequest {
  requestId: number;
  input: SandboxInput;
}

export interface WorkerResponse {
  requestId: number;
  output?: SandboxOutput;
  elapsedMs?: number;
  error?: string;
}

const workerScope = globalThis as unknown as {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (msg: WorkerResponse) => void;
};

workerScope.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const { requestId, input } = ev.data;
  const startedAt = performance.now();
  try {
    const output = runSandbox(input);
    const elapsedMs = performance.now() - startedAt;
    workerScope.postMessage({ requestId, output, elapsedMs });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    workerScope.postMessage({ requestId, error: message });
  }
};
