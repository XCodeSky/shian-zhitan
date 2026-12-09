export function buildReportText(
  analysis: any,
  options?: {
    inputText?: string;
    sourceMode?: string;
    generatedAt?: Date;
    foodName?: string;
    sections?: Array<{ title: string; lines: string[] }>;
    notes?: string[];
  },
): string;
export function describeAllergen(entry: any): string;
export function shortCategory(category: string): string;
export function sourceDescription(sourceMode: string): string;
export function buildPortionReportSection(info: any, goalLabel?: string): { title: string; lines: string[] };
