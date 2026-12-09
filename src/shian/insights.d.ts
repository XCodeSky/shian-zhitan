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
export type NetContent = { value: number; unit: "g" | "mL"; source: "user" };
export function netUnitFor(analysis: any): "g" | "mL" | "";
export function normalizeUserNet(userNet: unknown, basisUnit?: string): NetContent | null;
export function resolveNetContent(
  rawText: string,
  basisUnit: string,
  userNet: unknown,
): {
  net: ReturnType<typeof detectNetContent>;
  user: NetContent | null;
  unit: string;
  confirmedNet: number | null;
  netSource: "user" | "label" | "unknown";
  userMismatch: boolean;
  labelMismatch: boolean;
  mismatchNote: string;
  isMultiPack: boolean;
};
export function buildGoalInsights(analysis: any, options?: any): any;
export function getPortionConfig(analysis: any, rawText?: string, options?: any): any;
export const FOCUS_GOALS: Array<{ id: string; label: string }>;
export const REFERENCE_LINKS: Array<{ label: string; url: string }>;
