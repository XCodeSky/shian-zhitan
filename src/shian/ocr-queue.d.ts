export class OcrCancelledError extends Error {}
export class OcrTimeoutError extends Error {}
export function createOcrQueue(options?: {
  pollMs?: number;
  graceMs?: number;
  defaultTimeoutMs?: number;
  onReset?: (reason: Error) => void;
}): {
  run<T>(task: (signal: AbortSignal) => Promise<T> | T, options?: { isCancelled?: () => boolean; timeoutMs?: number }): Promise<T>;
  pending(): number;
};
