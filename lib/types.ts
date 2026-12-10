// The shape CON-P returns (tray/CON-P.check-step.js), as the app reads it.

export type Box = { page: number; left: number; top: number; width: number; height: number };
export type Check = { key: string; ok: boolean; label: string; detail: string };

/** One field as read and checked (tray/CON-EXTRACT.check-step.js, checkField). */
export type FieldRead = {
  value: string;
  quote: string;
  page: number | null;
  ok: boolean;
  why: string;
  /** Not stated on the pages read. */
  empty?: boolean;
  /** Worked out rather than printed. */
  inferred?: boolean;
  /** Worked out by CON-P's check from other values: how (tray/CON-P.check-step.js, derive). */
  derived?: string;
  boxes?: Box[];
};
export type Row = Record<string, FieldRead>;

export type Section = {
  id: string;
  section: string;
  label: string;
  repeat: boolean;
  pages: number[];
  /** How its pages were found: sorted by the model, by the page's own words (cues), the opening pages, or none. */
  source: "sorted" | "cues" | "opening" | "none";
  rows: Row[];
  note: string;
  checks: Check[];
  status: "ready" | "held";
};

export type PageEntry = {
  n: number;
  /** The sections that read this page. */
  sections: string[];
  /** The sections the model tagged it with. */
  tagged: string[];
  heading: string | null;
  doc_type: string | null;
};

export type Flag = { page: number; reason: string };

export type Review = {
  ok: boolean;
  message: string;
  job_id: string;
  file_name: string;
  page_count: number;
  parts: number;
  doc_type: string;
  page_index: PageEntry[];
  sections: Section[];
  flags: Flag[];
  held: number;
  errors: { stage: string; ref: string | number; message: string }[];
  /** Every word, with its box, on the pages a section read or a flag names: for outlining and picking values. */
  words?: { v: number; pages: Array<{ n: number; w: Array<[string, number, number, number, number, number | null]> }> };
  started_at: string | null;
  finished_at: string | null;
};
