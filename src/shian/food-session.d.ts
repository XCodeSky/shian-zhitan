export type FoodOrigin = "empty" | "text" | "photo" | "sample" | "archive" | "workbench";
export type PhotoState = "none" | "loading" | "ready" | "recognizing" | "recognized" | "failed";
export type FoodStage = "empty" | "loading" | "photo-ready" | "recognizing" | "review" | "draft" | "confirmed" | "stale";

/** 手填净含量：数值、单位与来源。只按同单位的营养表换算。 */
export interface NetContent {
  value: number;
  unit: "g" | "mL";
  source: "user";
}

export interface FoodPhoto {
  url: string;
  label: string;
  owned: boolean;
}

export interface ConfirmedFood {
  text: string;
  analysis: any;
  mode: "text" | "ocr";
  name: string;
  at: Date;
  photoUsed: boolean;
  photoCount: number;
  thumb: { url: string; label: string } | null;
}

export interface Food {
  id: string;
  origin: FoodOrigin;
  name: string;
  draft: string;
  confirmed: ConfirmedFood | null;
  userNet: NetContent | null;
  photo: FoodPhoto | null;
  photoCount: number;
  photoState: PhotoState;
  photoMode: "new" | "append";
  ocrUsed: boolean;
  appendBase: string;
  photosUsed: number;
  currentPhotoUsed: boolean;
  lastRecognized: string;
  reviewPending: boolean;
  progress: { message: string; percent: number };
  error: string;
  task: { token: number; kind: string; [key: string]: unknown } | null;
}

export interface Ticket {
  foodId: string;
  token: number;
  kind: string;
  mode?: "new" | "append";
  [key: string]: unknown;
}

export interface PackSource {
  key: string;
  label: string;
  note: string;
  text: string;
}

export interface Board {
  a: Food;
  b: Food;
}

export function createFood(init?: {
  origin?: FoodOrigin;
  name?: string;
  draft?: string;
  userNet?: NetContent | null;
  photo?: FoodPhoto | null;
}): Food;
export function issueTicket(food: Food, kind: string, extra?: Record<string, unknown>): Ticket;
export function ticketIsCurrent(food: Food | null | undefined, ticket: Ticket | null | undefined): boolean;
export function settleTicket(food: Food, ticket: Ticket): void;
export function setUserNet(food: Food, value: unknown, unit: string): NetContent | null;
export function mergeRecognizedText(draft: string, text: string, mode?: "new" | "append"): string;
export function applyRecognizedText(food: Food, ticket: Ticket, text: string): boolean;
export function confirmDraft(
  food: Food,
  result: { analysis: any; mode: "text" | "ocr"; name: string; at?: Date; thumb?: { url: string; label: string } | null },
): ConfirmedFood;
export function foodStage(food: Food | null | undefined): FoodStage;
export function hasContent(food: Food | null | undefined): boolean;
export function extractFoodName(text: string, analysis?: any, fallback?: string): string;
export function releasePhoto(food: Food | null | undefined, revoke?: (url: string) => void): void;
export function createBoard(): Board;
export function slotOf(board: Board, foodId: string): "a" | "b" | null;
export function swapBoard(board: Board): void;
export function replaceSlot(board: Board, slot: "a" | "b", food?: Food): Food;
export function packSource(key: string, slotLabel: string, food: Food | null | undefined): PackSource | null;
export function defaultPackSource(entry: string, sources: PackSource[], preferred?: string | null): string | null;
