import { useEffect, useRef, useState } from "react";
import DocView, { type FieldBox, type Marked } from "./DocView";
import type { PageWords } from "@project/lib/locate";

// DocView, one part (up to 20 pages) at a time. A contract can run to hundreds
// of pages, far more than one response can carry, so each part is fetched as it nears the screen
// (or when a field on it is selected). Page numbers stay those of the whole file: marks, words and
// drawn boxes are shifted into and out of each part's own numbering here.

export type PartInfo = { index: number; first_page: number; page_count: number };

function Part({ part, load, marks, active, onPick, showAll, words, onDraw, need, scrollTo }: {
  part: PartInfo; load: (k: number) => Promise<Uint8Array>; marks: Marked[]; active: string | null; onPick: (k: string) => void;
  showAll: boolean; words: PageWords | null; onDraw?: (box: FieldBox) => void; need: boolean;
  scrollTo: { page: number; seq: number } | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(need);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shift = part.first_page - 1;
  const last = part.first_page + part.page_count - 1;
  useEffect(() => { if (need) setNear(true); }, [need]);
  useEffect(() => {
    if (near || !ref.current) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setNear(true); }, { rootMargin: "1200px 0px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near || bytes) return;
    let alive = true;
    load(part.index).then((b) => alive && setBytes(b)).catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [near]);
  const inPart = (p: number) => p >= part.first_page && p <= last;
  // Bring a page into view: once this part is drawn, find its page and scroll to it.
  useEffect(() => {
    if (!scrollTo || !inPart(scrollTo.page)) return;
    let tries = 0;
    const go = () => {
      const el = ref.current?.querySelectorAll(".page")[scrollTo.page - part.first_page] as HTMLElement | undefined;
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      else if (tries++ < 40) t = setTimeout(go, 150);
    };
    let t = setTimeout(go, 0);
    return () => clearTimeout(t);
  }, [scrollTo?.seq, !!bytes]);
  const localMarks = marks.filter((m) => inPart(m.box.page)).map((m) => ({ ...m, box: { ...m.box, page: m.box.page - shift } }));
  const localWords: PageWords | null = words ? { v: words.v, pages: words.pages.filter((p) => inPart(p.n)).map((p) => ({ ...p, n: p.n - shift })) } : null;
  return (
    <div ref={ref} className="part">
      {bytes ? (
        <DocView bytes={bytes} marks={localMarks} active={active} onPick={onPick} showAll={showAll} words={localWords}
          onDraw={onDraw ? (b) => onDraw({ ...b, page: b.page + shift }) : undefined} />
      ) : (
        <div className="pdf-empty part-wait" style={{ minHeight: Math.min(part.page_count, 3) * 400 }}>{error ?? "Loading pages…"}</div>
      )}
    </div>
  );
}

export default function PartsDoc({ parts, load, marks, active, onPick, showAll, words, onDraw, focusPage, scrollTo }: {
  parts: PartInfo[]; load: (k: number) => Promise<Uint8Array>; marks: Marked[]; active: string | null; onPick: (k: string) => void;
  showAll: boolean; words: PageWords | null; onDraw?: (box: FieldBox) => void;
  /** A page that must be loaded now: the one holding the selected field. */
  focusPage: number | null;
  /** A page to scroll to; seq changes each time it is asked for. */
  scrollTo: { page: number; seq: number } | null;
}) {
  return (
    <div className="parts">
      {parts.map((p) => (
        <Part key={p.index} part={p} load={load} marks={marks} active={active} onPick={onPick} showAll={showAll} words={words}
          onDraw={onDraw} scrollTo={scrollTo}
          need={p.index === 1 || [focusPage, scrollTo?.page].some((n) => n != null && n >= p.first_page && n < p.first_page + p.page_count)} />
      ))}
    </div>
  );
}
