import { z } from "zod";

// What a person may send as changes to a section: a decision (decide.post.ts) or a check (check.post.ts).

const box = z.object({ page: z.number().int().min(1), left: z.number().min(0).max(1), top: z.number().min(0).max(1),
  width: z.number().min(0).max(1), height: z.number().min(0).max(1) });
export const FIELD_ID = /^\d{1,2}\.[a-z0-9_]{1,40}$/;
export const edit = z.object({
  values: z.record(z.string().regex(FIELD_ID), z.string().max(20000)).optional(),
  quotes: z.record(z.string().regex(FIELD_ID), z.object({ text: z.string().max(20000), page: z.number().int().min(1) })).optional(),
  boxes: z.record(z.string().regex(FIELD_ID), box).optional(),
  rows: z.number().int().min(0).max(40).optional(),
  removed_rows: z.array(z.number().int().min(0).max(40)).max(40).optional(),
  confirmed: z.boolean().optional(),
});

