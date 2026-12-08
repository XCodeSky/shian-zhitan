export function detectNetContent(
  text?: string,
  unitHint?: string | { unit?: string },
): {
  amount: number | null;
  unitAmount: number | null;
  totalAmount: number | null;
  count: number;
  isMultiPack: boolean;
  unit: string;
  detected: boolean;
  multiPack: string;
};
export function buildGoalInsights(analysis: any, options?: any): any;
export function getPortionConfig(analysis: any, rawText?: string, options?: any): any;
export const FOCUS_GOALS: Array<{ id: string; label: string }>;
export const REFERENCE_LINKS: Array<{ label: string; url: string }>;
