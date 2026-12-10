#!/usr/bin/env python3
"""Scores the app's reviews against a labelled answer sheet (the POC's "LabelledResults" layout).

    python3 -I tools/score.py <workbook.xlsx|xlsm> <reviews dir> [--text <dir>] [--out report.md] [--json scores.json]

<reviews dir> holds one review.json per contract, named <store id>*.json (the id is the first
run of digits in the name, matched to the sheet's ID column with leading zeros ignored).

Scoring follows the POC's rules so the numbers compare: each field scores 0..1, a list (rent
periods, renewal dates) scores the share of labelled items found, a blank label matches a blank
answer, and a segment field (subletting, holdover) scores whether the lease has one. Each miss is
listed with what the app read and the words it read it from, because labels can be wrong too.

--text <dir> holds each contract's page text (<store id>*.json: DP-READ's saved reading, or a
CON-READ words file). A labelled value that is not printed anywhere in the document (a rider's
label taken from the base lease, say) is then reported as "not in this document" and left out of
the averages, rather than counted as a miss.

The workbook, the reviews and the report hold customer data: keep them out of the repo.
"""
import json, os, re, sys, zipfile, xml.etree.ElementTree as ET
from datetime import date

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}


def sheet(path, name):
    z = zipfile.ZipFile(path)
    ss = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
            ss.append("".join(t.text or "" for t in si.iter("{%s}t" % NS["m"])))
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
    for s in wb.find("m:sheets", NS):
        if s.get("name") != name:
            continue
        t = rels[s.get("{%s}id" % NS["r"])].lstrip("/")
        t = t if t.startswith("xl/") else "xl/" + t
        rows = []
        for row in ET.fromstring(z.read(t)).iter("{%s}row" % NS["m"]):
            r = {}
            for c in row.findall("m:c", NS):
                col = re.match(r"[A-Z]+", c.get("r")).group()
                v = c.find("m:v", NS)
                typ = c.get("t")
                if typ == "s" and v is not None:
                    val = ss[int(v.text)]
                elif typ == "inlineStr":
                    val = "".join(x.text or "" for x in c.iter("{%s}t" % NS["m"]))
                else:
                    val = v.text if v is not None else None
                if val not in (None, ""):
                    r[col] = val
            rows.append(r)
        return rows
    raise SystemExit(f"no sheet {name!r} in {path}")


# ---- normalising -------------------------------------------------------------------------------

MONTHS = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}
WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
         "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30}


def items(v):
    """A labelled cell holds several values separated by ';' or new lines."""
    if v is None:
        return []
    if isinstance(v, list):
        return [x for x in v if str(x).strip()]
    return [x.strip() for x in re.split(r";|\n(?=\S)", str(v)) if x.strip()]


def as_date(s):
    s = str(s).strip().lower().replace("*", "").replace(",", " ")
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return date(int(m[1]), int(m[2]), int(m[3]))
    try:
        if re.match(r"^\d{5}(\.\d+)?$", s):  # an Excel serial date
            return date.fromordinal(date(1899, 12, 30).toordinal() + int(float(s)))
    except ValueError:
        return None
    mon = next((MONTHS[k] for k in MONTHS if re.search(r"\b" + k, s)), None)
    year = re.search(r"\b(19|20)\d{2}\b", s)
    day = re.search(r"\b(\d{1,2})(st|nd|rd|th|t)?\b(?!\d)", re.sub(r"\b(19|20)\d{2}\b", "", s))
    if mon and year and day:
        try:
            return date(int(year[0]), mon, int(day[1]))
        except ValueError:
            return None
    m = re.match(r"^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$", s)
    if m:
        y = int(m[3]) + (2000 if len(m[3]) == 2 else 0)
        for d, mo in ((int(m[1]), int(m[2])), (int(m[2]), int(m[1]))):
            try:
                return date(y, mo, d)
            except ValueError:
                pass
    return None


def as_number(s):
    t = str(s).lower().replace(",", "")
    m = re.search(r"-?\d+(\.\d+)?", t)
    if m:
        return float(m[0])
    for w, n in WORDS.items():
        if re.search(r"\b" + w + r"\b", t):
            return float(n)
    return None


def as_length(s):
    """'five (5) years', '5 year', '60 months' -> months."""
    t = str(s).lower()
    n = as_number(t)
    if n is None:
        return None
    if "month" in t:
        return n
    if "day" in t:
        return round(n / 30.4)
    return n * 12


def as_unit(s):
    t = str(s).lower()
    for u in ("day", "week", "month", "year"):
        if u in t:
            return u
    return t.strip()


def as_day(s):
    t = str(s).lower().replace("*", "")
    if "first" in t or re.search(r"\b1(st|t)?\b", t):
        return 1
    if "last" in t:
        return 31
    n = as_number(t)
    return int(n) if n else None


def words(s):
    t = re.sub(r"[^a-z0-9 ]", " ", str(s).lower())
    stop = {"the", "of", "and", "inc", "llc", "l", "c", "ltd", "limited", "pty", "co", "corp", "corporation", "company", "a"}
    return {w for w in t.split() if w and w not in stop}


def similar(a, b):
    x, y = words(a), words(b)
    if not x or not y:
        return 0.0
    return len(x & y) / max(len(x), len(y))


def yes(s):
    return str(s).strip().lower() in ("yes", "y", "true", "1")


# ---- reading the app's review ------------------------------------------------------------------

def rows_of(review, section):
    for s in review.get("sections", []):
        if s.get("section") == section:
            return s.get("rows") or []
    return []


def val(field):
    if not field or field.get("empty") or field.get("value") in (None, ""):
        return None
    return field["value"]


def get(review, section, key, all_rows=False):
    rows = rows_of(review, section)
    out = [(val(r.get(key)), r.get(key) or {}) for r in rows]
    out = [(v, f) for v, f in out if v is not None]
    return out if all_rows else (out[0] if out else (None, {}))


def joined(review, section, keys):
    rows = rows_of(review, section)
    if not rows:
        return None, {}
    parts = [str(val(rows[0].get(k))) for k in keys if val(rows[0].get(k))]
    return (", ".join(parts) or None), rows[0].get(keys[0]) or {}


# ---- the fields the POC scored -----------------------------------------------------------------

def one(kind):
    def score(label, got):
        if not items(label):
            return 1.0 if got in (None, "") else 0.0
        if got in (None, ""):
            return 0.0
        lab = " ".join(items(label))  # one value, sometimes wrapped onto several lines
        if kind == "date":
            return 1.0 if as_date(lab) and as_date(lab) == as_date(got) else 0.0
        if kind == "number":
            a, b = as_number(lab), as_number(got)
            return 1.0 if a is not None and b is not None and abs(a - b) < 0.01 else 0.0
        if kind == "length":
            return 1.0 if as_length(lab) == as_length(got) else 0.0
        if kind == "unit":
            return 1.0 if as_unit(lab) == as_unit(got) else 0.0
        if kind == "day":
            return 1.0 if as_day(lab) == as_day(got) else 0.0
        if kind == "name":
            return 1.0 if similar(lab, got) >= 0.8 else 0.0
        if kind == "address":
            # The share of the label's words the app found: an address may be written with more
            # or fewer parts (country, county) and still be the same place.
            x, y = words(lab), words(got)
            return 1.0 if x and len(x & y) / len(x) >= 0.6 else 0.0
        if kind == "yesno":
            return 1.0 if yes(lab) == yes(got) else 0.0
        return 1.0 if str(lab).strip().lower() == str(got).strip().lower() else 0.0
    return score


def many(kind):
    eq = {"date": lambda a, b: as_date(a) and as_date(a) == as_date(b),
          "number": lambda a, b: as_number(a) is not None and as_number(b) is not None and abs(as_number(a) - as_number(b)) < 0.01}[kind]

    def score(label, got):
        lab = items(label)
        got = items(got)
        if not lab:
            return 1.0 if not got else 0.0
        left = list(got)
        hit = 0
        for x in lab:
            for i, y in enumerate(left):
                if eq(x, y):
                    hit += 1
                    del left[i]
                    break
        return hit / len(lab)
    return score


def segment(label, got):
    return 1.0 if bool(items(label)) == yes(got) else 0.0


FIELDS = [
    # (sheet column, how to read the app's review, how to score)
    ("Preamble_Agreement Date", lambda r: get(r, "parties", "agreement_date"), one("date")),
    ("Preamble_Landlord Address", lambda r: joined(r, "parties", ["landlord_address_1", "landlord_address_2", "landlord_city", "landlord_state", "landlord_zip", "landlord_country"]), one("address")),
    ("Preamble_Landlord Email", lambda r: get(r, "parties", "landlord_email"), one("text")),
    ("Preamble_Landlord Legal Name", lambda r: get(r, "parties", "landlord_name"), one("name")),
    ("Preamble_Landlord Phone Number", lambda r: get(r, "parties", "landlord_phone"), one("text")),
    ("Preamble_Tenant Legal Name", lambda r: get(r, "parties", "tenant_name"), one("name")),
    ("Premises_Address", lambda r: joined(r, "premises", ["unit", "located_in", "street", "city", "county", "state", "zip", "country"]), one("address")),
    ("Premises_Rentable Area", lambda r: get(r, "premises", "rentable_area"), one("number")),
    ("Initial Term_End Date", lambda r: get(r, "term", "expiration_date"), one("date")),
    ("Initial Term_Start Date", lambda r: get(r, "term", "commencement_date"), one("date")),
    ("Initial Term_Term", lambda r: get(r, "term", "term_length"), one("length")),
    ("Recurring Costs_Annual Amount", lambda r: lst(r, "rent", "annual_amount"), many("number")),
    ("Recurring Costs_Due Day", lambda r: get(r, "rent", "due_day"), one("day")),
    ("Recurring Costs_Effective From", lambda r: lst(r, "rent", "effective_from"), many("date")),
    ("Recurring Costs_Effective To", lambda r: lst(r, "rent", "effective_to"), many("date")),
    ("Recurring Costs_Period Amount", lambda r: lst(r, "rent", "period_amount"), many("number")),
    ("Renewal Option_Auto Renewal", lambda r: get(r, "renewal", "auto_renewal"), one("yesno")),
    ("Renewal Option_End Date", lambda r: lst(r, "renewal", "end_date"), many("date")),
    ("Renewal Option_Notice Period", lambda r: get(r, "renewal", "notice_period"), one("number")),
    ("Renewal Option_Option UOM", lambda r: get(r, "renewal", "option_uom"), one("unit")),
    ("Renewal Option_Start Date", lambda r: lst(r, "renewal", "start_date"), many("date")),
    ("Security Deposit_Total Amount", lambda r: get(r, "deposit", "total_amount"), one("number")),
    ("Subletting Segment", lambda r: get(r, "subletting", "in_lease"), segment),
    ("Holdover Segment", lambda r: get(r, "holdover", "in_lease"), segment),
]


# ---- is a labelled value in the document at all? ----------------------------------------------

def page_text(doc):
    """DP-READ's reading (pages[].blocks[].lines[].text) or a words file (pages[].lines[].t|text)."""
    for _ in range(3):
        if isinstance(doc, str):
            doc = json.loads(doc)
    doc = doc.get("response", doc) if isinstance(doc, dict) else doc
    pages = doc.get("pages", []) if isinstance(doc, dict) else doc
    out = []
    for p in pages:
        for b in p.get("blocks", [p]):
            for l in b.get("lines", []):
                out.append(str(l.get("text") or l.get("t") or "") if isinstance(l, dict) else str(l))
    return " ".join(out)


DATE_RE = re.compile(r"(?:[A-Za-z]{3,9}\.?\s+\d{1,2}\w{0,2},?\s+\d{4})|(?:\d{1,2}\w{0,2}\s+(?:day\s+of\s+)?[A-Za-z]{3,9},?\s+\d{4})|(?:\d{1,2}[/.]\d{1,2}[/.]\d{2,4})")


def in_document(kind, label, text, cache):
    if "dates" not in cache:
        cache["dates"] = {as_date(m) for m in DATE_RE.findall(text)} - {None}
        cache["numbers"] = {round(float(x), 2) for x in re.findall(r"\d+(?:\.\d+)?", re.sub(r"(?<=\d),(?=\d{3})", "", text))}
        cache["words"] = words(text)
    for item in items(label) or [label]:
        if kind == "date":
            d = as_date(item)
            if d and d in cache["dates"]:
                return True
        elif kind == "number":
            n = as_number(item)
            if n is not None and round(n, 2) in cache["numbers"]:
                return True
        else:
            # The label's words as a phrase (letters and digits only), so common words alone
            # ("years", "months", "first") never make a value look printed.
            if "flat" not in cache:
                cache["flat"] = " ".join(re.sub(r"[^a-z0-9]+", " ", text.lower()).split())
            phrase = " ".join(re.sub(r"[^a-z0-9]+", " ", str(item).lower()).split())
            if phrase and phrase in cache["flat"]:
                return True
            # An address or name may be laid out differently: every number and most words present.
            w = words(item)
            nums = {x for x in w if x.isdigit()}
            if kind == "place" and len(w) >= 3 and nums <= cache["words"] and len(w & cache["words"]) / len(w) >= 0.8:
                return True
    return False


KIND_OF = {}  # sheet column -> "date" | "number" | "text": what to look for in the document


def lst(review, section, key):
    got = get(review, section, key, all_rows=True)
    return ([v for v, _ in got] or None), (got[0][1] if got else {})


for _name, _kind in [("Preamble_Agreement Date", "date"), ("Initial Term_End Date", "date"), ("Initial Term_Start Date", "date"),
                     ("Recurring Costs_Effective From", "date"), ("Recurring Costs_Effective To", "date"), ("Renewal Option_End Date", "date"),
                     ("Renewal Option_Start Date", "date"), ("Premises_Rentable Area", "number"), ("Recurring Costs_Annual Amount", "number"),
                     ("Recurring Costs_Period Amount", "number"), ("Renewal Option_Notice Period", "number"), ("Security Deposit_Total Amount", "number")]:
    KIND_OF[_name] = _kind
for _name in ["Preamble_Landlord Address", "Preamble_Landlord Legal Name", "Preamble_Tenant Legal Name", "Premises_Address"]:
    KIND_OF[_name] = "place"
# Never tested for presence: yes/no answers, worked-out dates (a term end is often only implied),
# and short values (a notice period of 6, a unit) that would be found anywhere.
SKIP_PRESENCE = {"Renewal Option_Auto Renewal", "Subletting Segment", "Holdover Segment", "Initial Term_End Date",
                 "Recurring Costs_Effective To", "Renewal Option_Start Date", "Renewal Option_End Date",
                 "Renewal Option_Notice Period", "Renewal Option_Option UOM"}


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    out = sys.argv[sys.argv.index("--out") + 1] if "--out" in sys.argv else None
    text_dir = sys.argv[sys.argv.index("--text") + 1] if "--text" in sys.argv else None
    json_out = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None
    args = [a for a in args if a not in (out, text_dir, json_out)]
    if len(args) < 2:
        raise SystemExit(__doc__)
    book, folder = args[0], args[1]
    rows = sheet(book, "LabelledResults")
    head = rows[0]
    col = {v: k for k, v in head.items()}
    labels = {str(r["A"]).lstrip("0"): r for r in rows[1:] if r.get("A")}
    reviews = {}
    for f in sorted(os.listdir(folder)):
        m = re.match(r"\D*(\d+)", f)
        if f.endswith(".json") and m:
            reviews[m[1].lstrip("0")] = json.load(open(os.path.join(folder, f)))
    lines, totals, per_field = [], [], {c: [] for c, _, _ in FIELDS}
    per_doc = {}
    for doc in sorted(reviews, key=int):
        if doc not in labels:
            lines.append(f"\n## {doc}: not in the labelled sheet, skipped")
            continue
        lab, rev = labels[doc], reviews[doc]
        scores, misses, absent = [], [], []
        fields = {}
        text, cache = None, {}
        if text_dir:
            for f in os.listdir(text_dir):
                m = re.match(r"\D*(\d+)", f)
                if m and m[1].lstrip("0") == doc and f.endswith(".json"):
                    text = page_text(open(os.path.join(text_dir, f)).read())
        for name, read, score in FIELDS:
            got, field = read(rev)
            label = lab.get(col[name])
            s = score(label, ";".join(map(str, got)) if isinstance(got, list) else got)
            if s < 1 and text is not None and items(label) and name not in SKIP_PRESENCE and not in_document(KIND_OF.get(name, "text"), label, text, cache):
                absent.append(f"| {name} | {str(label).replace(chr(10), ' ')[:80]} | {str(got)[:60]} |")
                continue
            scores.append(s)
            fields[name] = s
            per_field[name].append(s)
            if s < 1:
                quote = (field.get("quote") or "").replace("\n", " ")[:160]
                misses.append(f"| {name} | {s:.2f} | {str(lab.get(col[name], '')).replace(chr(10), ' ')[:80]} | {str(got)[:80]} | p{field.get('page') or '-'} {quote} |")
        total = sum(scores) / max(len(scores), 1)
        totals.append(total)
        per_doc[doc] = {"score": total, "fields": fields, "absent": len(absent)}
        lines.append(f"\n## {doc}: {total:.1%} of {len(scores)} fields" + (f" ({len(absent)} labelled values not in this document, left out)" if absent else "") + "\n")
        if misses:
            lines += ["| Field | Score | Label | App | Read from |", "|---|---|---|---|---|"] + misses
        if absent:
            lines += ["", "Not in this document (the label must come from another one):", "", "| Field | Label | App |", "|---|---|---|"] + absent
    summary = [f"# Scored {len(totals)} contracts: average {sum(totals) / max(len(totals), 1):.1%}\n", "| Field | Average |", "|---|---|"]
    for name, _, _ in FIELDS:
        v = per_field[name]
        if v:
            summary.append(f"| {name} | {sum(v) / len(v):.0%} |")
    text = "\n".join(summary + lines) + "\n"
    if out:
        open(out, "w").write(text)
    if json_out:
        json.dump({"average": sum(totals) / max(len(totals), 1), "docs": per_doc}, open(json_out, "w"), indent=1)
    print("\n".join(summary))


if __name__ == "__main__":
    main()
