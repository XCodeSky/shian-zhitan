export function formatNum(n: number): string;
export function normalizeNutrientName(item: string): string;
export function normalizeComparator(raw: string): "<" | "≤" | null;
export function normalizeUnitToken(raw: string): string;
export function canonicalUnitFor(itemName: string): string;
export function parseNutrientMeasurement(
  item: string,
  rawValue: string,
): {
  item: string;
  rawValue: string;
  rawAmount: number | null;
  rawUnit: string;
  comparator: "<" | "≤" | null;
  canonicalAmount: number | null;
  canonicalUnit: string;
  converted: boolean;
  unitMismatch: boolean;
  isLabeledZero: boolean;
  min: number | null;
  max: number | null;
  exclusiveUpper: boolean;
};
export function scaleMeasurement(measurement: any, factor: number): any;
export function formatMeasurement(measurement: any, fallback?: string): string;
export function compareMeasurements(
  a: any,
  b: any,
  prefer?: "lower" | "higher",
): {
  status: "missing" | "separated" | "equal" | "overlap" | "labeled_zero";
  comparable: boolean;
  winner: "a" | "b" | null;
  diff?: number | null;
  diffText: string;
};
export function validateNutritionConsistency(rows: any[]): {
  hasConflict: boolean;
  warnings: string[];
  conflictedItems: Set<string>;
};
