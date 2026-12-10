// The field check CON-EXTRACT runs (tray/CON-EXTRACT.check-step.js), as the app uses it to check a
// reviewer's corrections, so the app and Tray can never disagree on what "found on the page"
// means. A Tray script step cannot import anything, so the step is the source; tools/sync.mjs
// wraps it as lib/check-step.gen.ts, and tests/fields.test.ts fails if that copy is out of date.

import stepModule from "./check-step.gen";
import type { FieldDef } from "./fields";
import type { FieldRead } from "./types";

type Step = {
  norm(s: string): string;
  bare(s: string): string;
  quoteIn(quote: string, text: string): boolean;
  datesIn(s: string): string[];
  toDate(s: string): string | null;
  numbersIn(s: string): number[];
  checkField(f: FieldDef, raw: unknown, pageText: Record<number, string>, nums: number[]): FieldRead;
};

const step = stepModule as Step;

export const { norm, bare, quoteIn, datesIn, toDate, numbersIn } = step;

/** The page text a check compares against, from the words kept for the review. */
export function pageTexts(words: { pages: Array<{ n: number; w: Array<[string, ...unknown[]]> }> } | null | undefined, pages: number[]): Record<number, string> {
  const out: Record<number, string> = {};
  for (const p of words?.pages ?? []) if (pages.includes(p.n)) out[p.n] = norm(p.w.map((w) => w[0]).join(" "));
  return out;
}

/** Check one field as it now stands (a reviewer's value with the read's quote), against the pages. */
export function checkField(f: FieldDef, value: string, quote: string, page: number | null, pageText: Record<number, string>, nums: number[]): FieldRead {
  return step.checkField(f, { value, quote, page }, pageText, nums);
}
