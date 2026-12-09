export function decodeOcrImage(file: File | Blob): Promise<HTMLImageElement | ImageBitmap>;
export function runBrowserOcr(
  image: any,
  onProgress?: (message: string, percent: number) => void,
  options?: { crop?: any; isCancelled?: () => boolean; timeoutMs?: number },
): Promise<{ text: string; confidence: number | null; engine?: string; mode?: string }>;
export function pendingOcrJobs(): number;
