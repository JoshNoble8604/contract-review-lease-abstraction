// What a lease abstract holds: the sections the pipeline reads, and the fields in each.
//
// One list, used everywhere: CON-P's grouping step carries a copy (tray/CON-P.group-step.js puts
// each section's fields on its candidate, so CON-EXTRACT's prompt and checks read them from there;
// tests/fields.test.ts keeps the copy equal to this one), the review screen labels fields from it,
// and the Tango export maps each field to its Tango tab and field name.
//
// The fields are the "In Document" fields of the Tango lease data points that the proof of
// concept's answer key covered.
//
// kind     how a value is written and checked:
//   text     copied exactly as printed; must appear in the quote
//   date     written YYYY-MM-DD; the quote must print that date (any common format)
//   money    a plain number ("4370.67"); the quote must print that amount
//   number   a plain number ("800"); the quote must print it
//   enum     one of `options`; the quote is the words it was read from
//   yesno    "Yes" or "No"; the quote is the words that say so
//   clause   the clause itself, word for word (it is its own quote)
// inferable  the value may be worked out rather than printed (a currency from "$" and the
//            country): it passes with no quote, marked "inferred", and a person sees it marked.
// derived    how the value is worked out from other fields when the document implies it but does
//            not print it (an expiry from a commencement and a length, a renewal term's dates, a
//            first-notice date). CON-P's check (tray/CON-P.check-step.js) works these out after
//            every section is read, from values that passed their own checks only, and fills a
//            field only when it is empty or when the model's own working-out matches; the value
//            is marked "worked out" with how. The prompt tells the model the same rule.
// required   a lease (document type "Lease") must have it; missing, the section waits for a person.

export type Kind = "text" | "date" | "money" | "number" | "enum" | "yesno" | "clause";
export type FieldDef = {
  key: string;
  label: string;
  kind: Kind;
  hint: string;
  options?: string[];
  tango?: [string, string];
  required?: boolean;
  inferable?: boolean;
  derived?: string;
};
/** A section of the abstract.
 *  sort     what a page states for it to be sorted into it (one line of CON-READ's sorting prompt).
 *  hint     where in a document the section is, for the model filling it in (CON-EXTRACT).
 *  cues     extra words or phrases that point a page to it, besides CON-READ's own patterns for the
 *           built-in sections: a section the model tagged no page with is read from these pages.
 *  opening  also read the document's first two pages and its signature pages (the parties).
 *  tables   a page of it laid out as a table is read again with Merlin IDP's tables on. */
export type SectionDef = {
  id: string; label: string; repeat: boolean; hint: string; sort: string; fields: FieldDef[];
  cues?: string[]; opening?: boolean; tables?: boolean;
};

/** The version of the field meanings below. A review read under an older version (CON-P writes
 *  fields_version on every review) has the fields whose meaning changed since held for a person
 *  in the app (lib/abstract.ts): a value read under the old meaning is not the new field's value. */
export const FIELDS_VERSION = 2;
/** "<section>.<field>" whose meaning or kind changed, by the version that changed it. */
export const CHANGED_FIELDS: Record<number, string[]> = {
  2: ["renewal.option_uom", "renewal.notice_period", "renewal.option_length", "renewal.landlord_to_provide", "renewal.rolling_option",
    "renewal.first_notice", "parties.agreement_date", "premises.rentable_area"],
};
/** The fields whose meaning changed after a review read under `version`. */
export function changedSince(version: number): Set<string> {
  const out = new Set<string>();
  for (const [v, keys] of Object.entries(CHANGED_FIELDS)) if (Number(v) > version) keys.forEach((k) => out.add(k));
  return out;
}

const CURRENCIES = ["USD", "CAD", "AUD", "NZD", "GBP", "EUR", "JPY", "CNY", "Other"];

export const SECTIONS: SectionDef[] = [
  {
    id: "parties", label: "Document and parties", repeat: false, opening: true,
    sort: "names the landlord or the tenant as parties (the opening paragraph, a basic lease information or summary page, the notices clause with addresses, the signature page)",
    hint: "the opening paragraph, any basic lease information or summary page, the notices clause and the signature page",
    fields: [
      { key: "document_type", label: "Document type", kind: "enum", required: true, hint: "what this document is",
        options: ["Lease", "Amendment", "Renewal or extension", "Sublease", "Assignment", "Termination or surrender", "Landlord or tenant details change", "Notice or letter", "Other"] },
      { key: "agreement_date", label: "Agreement date", kind: "date", tango: ["Basic Info", "Lease Execution"], hint: "the date the document is dated or executed: the date it says it is made or dated; failing that, the date written at its execution (the latest signing date, or the guarantors' if they sign last)" },
      { key: "tenant_name", label: "Tenant", kind: "text", required: true, tango: ["Accounting Information", "Entity"], hint: "the tenant's legal name only, as printed, without the description that follows it (e.g. not \", a Delaware limited liability company\")" },
      { key: "landlord_name", label: "Landlord", kind: "text", required: true, tango: ["Contacts (Landlord)", "Company Name"], hint: "the landlord's legal name only, as printed, without the description that follows it (e.g. not \", a Delaware limited liability company\")" },
      { key: "landlord_address_1", label: "Landlord address line 1", kind: "text", tango: ["Contacts (Landlord)", "Address 1"], hint: "the landlord's notice address: street line" },
      { key: "landlord_address_2", label: "Landlord address line 2", kind: "text", tango: ["Contacts (Landlord)", "Address 2"], hint: "the landlord's notice address: suite, floor or second line" },
      { key: "landlord_city", label: "Landlord city", kind: "text", tango: ["Contacts (Landlord)", "City"], hint: "the landlord's notice address: city" },
      { key: "landlord_state", label: "Landlord state / province", kind: "text", tango: ["Contacts (Landlord)", "State"], hint: "the landlord's notice address: state or province" },
      { key: "landlord_zip", label: "Landlord zip / postal code", kind: "text", tango: ["Contacts (Landlord)", "Zip Code"], hint: "the landlord's notice address: zip or postal code" },
      { key: "landlord_country", label: "Landlord country", kind: "text", inferable: true, tango: ["Contacts (Landlord)", "Country"], hint: "the landlord's notice address: country" },
      { key: "landlord_email", label: "Landlord email", kind: "text", tango: ["Contacts (Landlord)", "Company Email"], hint: "the landlord's email address" },
      { key: "landlord_phone", label: "Landlord phone", kind: "text", tango: ["Contacts (Landlord)", "Phone Number"], hint: "the landlord's phone number" },
    ],
  },
  {
    id: "premises", label: "Premises", repeat: false,
    sort: "describes the premises: its address, unit, shopping centre or building, or states its floor area (also when the area is stated in an additional or special provision)",
    hint: "the description of the premises: its address, shopping centre or building, and floor area",
    fields: [
      { key: "located_in", label: "Located in (centre or building)", kind: "text", tango: ["Address & Other Info", "Located In"], hint: "the shopping centre, mall or building the premises are in" },
      { key: "street", label: "Street", kind: "text", required: true, tango: ["Address & Other Info", "Street/Po Box"], hint: "the premises' street address" },
      { key: "unit", label: "Unit / suite", kind: "text", tango: ["Address & Other Info", "Add'l Address"], hint: "the shop, unit, suite or room number" },
      { key: "city", label: "City", kind: "text", required: true, tango: ["Address & Other Info", "Lease City"], hint: "the premises' city or suburb" },
      { key: "county", label: "County", kind: "text", tango: ["Address & Other Info", "Lease County"], hint: "the premises' county, only if printed" },
      { key: "state", label: "State / province", kind: "text", tango: ["Address & Other Info", "Lease State/Province"], hint: "the premises' state or province" },
      { key: "zip", label: "Zip / postal code", kind: "text", tango: ["Address & Other Info", "Zip/Postal Code"], hint: "the premises' zip or postal code" },
      { key: "country", label: "Country", kind: "text", inferable: true, tango: ["Accounting Information", "Country"], hint: "the premises' country" },
      { key: "rentable_area", label: "Rentable area", kind: "number", tango: ["Basic Info", "Rentable Area"], hint: "the floor area of the premises as the document's text states it (e.g. \"the floor area is about 150 square metres\"), the number only; use a figure printed only on a plan or drawing just when the text states none" },
      { key: "area_measure", label: "Area measure", kind: "enum", options: ["Square Feet", "Square Meters"], tango: ["Basic Info", "Area Measure"], hint: "the unit of the rentable area, as the text states it" },
      { key: "area_comments", label: "Area comments", kind: "text", tango: ["Basic Info", "Area Comments"], hint: "anything printed about how the area was measured, or that it is approximate" },
    ],
  },
  {
    id: "term", label: "Term", repeat: false, tables: true,
    sort: "states when the term commences or expires, or how long it is (including a schedule item such as \"Item 4 Lease term: 5 years from ...\")",
    hint: "the term of the lease: when it starts, when it ends and how long it runs",
    fields: [
      { key: "commencement_date", label: "Commencement date", kind: "date", required: true, tango: ["Basic Info", "Rent Commencement"], hint: "the date the term (or rent) commences" },
      { key: "expiration_date", label: "Expiration date", kind: "date", required: true, tango: ["Basic Info", "Current Term End"], hint: "the date the current (initial) term ends, before any renewal option is exercised; not a final expiry date that counts the renewal terms (e.g. \"final expiry date\" in a lease with two 5-year renewals is the end of the last renewal, not of this term)", derived: "the commencement date plus the term length, less one day" },
      { key: "term_length", label: "Term length", kind: "text", hint: "the length of the term as printed, e.g. \"FIVE (5) Years\"" },
    ],
  },
  {
    id: "rent", label: "Base rent", repeat: true, tables: true,
    sort: "states the base or minimum rent, a rent schedule, when or how rent is paid, rent increases, or a rent-free period, rent abatement or rent concession",
    hint: "the base or minimum rent: one row per period of the rent schedule",
    fields: [
      { key: "effective_from", label: "From", kind: "date", tango: ["Recurring", "Effective From"], hint: "the first day of this rent period: the day this rent starts to be payable; when the lease gives a rent-free period at the start, the first period starts when that period ends" },
      { key: "effective_to", label: "To", kind: "date", tango: ["Recurring", "Effective To"], hint: "the last day of this rent period", derived: "the day before the next period starts; for the last period, the expiration date" },
      { key: "annual_amount", label: "Annual amount", kind: "money", required: true, tango: ["Recurring", "Annual Amount"], hint: "the yearly base rent for this period" },
      { key: "period_amount", label: "Amount per payment", kind: "money", tango: ["Recurring", "Period Amount"], hint: "the amount of each payment, e.g. the monthly rent", derived: "the annual amount divided by the payments a year (12 monthly, 4 quarterly, 2 semi-annually, 1 annually)" },
      { key: "frequency", label: "Frequency", kind: "enum", options: ["Monthly", "Quarterly", "Semi-annually", "Annually"], tango: ["Recurring", "Frequency"], hint: "how often rent is paid" },
      { key: "due_day", label: "Due day", kind: "text", tango: ["Recurring", "Due Day"], hint: "when each payment is due, as printed, e.g. \"first day of each month\"" },
      { key: "currency", label: "Currency", kind: "enum", options: CURRENCIES, inferable: true, tango: ["Recurring", "Currency"], hint: "the rent's currency, as an ISO code" },
      { key: "rent_terms", label: "Rent clause", kind: "clause", tango: ["Recurring", "Comments"], hint: "the sentence that sets this rent, word for word" },
    ],
  },
  {
    id: "renewal", label: "Renewal options", repeat: true, tables: true,
    sort: "grants an option to renew or extend the term",
    hint: "any option to renew or extend the term: one row per option",
    fields: [
      { key: "start_date", label: "Option term start", kind: "date", tango: ["Options and Terms", "Start Date"], hint: "when this renewal term would start: a renewal date printed in the document for this option, exactly as printed; work it out only when none is printed", derived: "the day after the term (or the previous option's term) ends" },
      { key: "end_date", label: "Option term end", kind: "date", tango: ["Options and Terms", "End Date"], hint: "when this renewal term would end", derived: "the option term's start plus the option length, less one day" },
      { key: "option_length", label: "Option length", kind: "text", hint: "how long this renewal term runs, as printed, e.g. \"FIVE (5) Years\"" },
      { key: "option_uom", label: "Notice period unit", kind: "enum", options: ["Days", "Weeks", "Months", "Years"], tango: ["Options and Terms", "Option UOM"], hint: "the unit of the notice period (Tango's Option UOM is the notice period's unit, not the option length's)" },
      { key: "notice_period", label: "Notice period", kind: "number", tango: ["Options and Terms", "Notice Period"], hint: "how long before the term ends notice to exercise the option is to be given, the number only: the earliest time when the document gives one (e.g. 9 for \"no earlier than NINE (9) months before the term ends\"), otherwise the deadline (e.g. 180 for \"not less than 180 days before\"); a schedule or item stating it overrides the general clause" },
      { key: "notice_type", label: "Notice period is", kind: "enum", options: ["Earliest", "Latest", "Window"], hint: "what the notice period sets: \"Earliest\" when notice may be given no earlier than that (\"not earlier than 9 months before\"), \"Latest\" when it is a deadline (\"not less than 180 days before\", \"no later than\"), \"Window\" when the document gives both an earliest and a latest time (the notice period is then the earlier, longer one)" },
      { key: "first_notice", label: "First notice date", kind: "date", tango: ["Options and Terms", "First Notice"], hint: "the earliest date notice to exercise this option may be given; none when the document sets only a deadline", derived: "the day the term (or the previous option's term) ends, less the notice period, when the notice period is the earliest notice may be given" },
      { key: "option_party", label: "Option party", kind: "enum", options: ["Tenant", "Landlord", "Either"], tango: ["Options and Terms", "Option Party"], hint: "who holds the option" },
      { key: "landlord_to_provide", label: "Landlord to provide", kind: "yesno", tango: ["Options and Terms", "Landlord To Provide"], hint: "whether the landlord must offer or give notice of the option to the tenant (\"No\" when the tenant simply exercises it)" },
      { key: "auto_renewal", label: "Renews automatically", kind: "yesno", tango: ["Options and Terms", "Auto Renewal"], hint: "whether the term extends automatically, without the tenant giving notice" },
      { key: "rolling_option", label: "Rolling option", kind: "yesno", tango: ["Options and Terms", "Rolling Option"], hint: "whether the tenant may end the lease on an ongoing basis after a minimum period, with notice (a rolling break right)" },
      { key: "option_terms", label: "Option clause", kind: "clause", tango: ["Options and Terms", "Comments"], hint: "the option clause, word for word" },
    ],
  },
  {
    id: "deposit", label: "Security deposit", repeat: false,
    sort: "requires a security deposit, bond or bank guarantee",
    hint: "any security deposit, bond or bank guarantee",
    fields: [
      { key: "total_amount", label: "Amount", kind: "money", tango: ["Tracking Worksheets (Security Deposit)", "Total Amount"], hint: "the amount of the deposit" },
      { key: "currency", label: "Currency", kind: "enum", options: CURRENCIES, inferable: true, tango: ["Tracking Worksheets (Security Deposit)", "Currency"], hint: "the deposit's currency, as an ISO code" },
      { key: "effective_from", label: "Effective from", kind: "date", tango: ["Tracking Worksheets (Security Deposit)", "Effective From"], hint: "when the deposit is held from" },
      { key: "effective_to", label: "Effective to", kind: "date", tango: ["Tracking Worksheets (Security Deposit)", "Effective To"], hint: "when the deposit is returned or ends" },
      { key: "deposit_terms", label: "Deposit clause", kind: "clause", tango: ["Tracking Worksheets (Security Deposit)", "Comments"], hint: "the deposit clause, word for word" },
    ],
  },
  {
    id: "subletting", label: "Subletting and assignment", repeat: false,
    sort: "restricts or permits assigning the lease or subletting the premises",
    hint: "the clause on assigning the lease or subletting the premises",
    fields: [
      { key: "in_lease", label: "Clause in the document", kind: "yesno", tango: ["Clauses (Subletting)", "Exists in Lease"], hint: "whether the document has a subletting or assignment clause" },
      { key: "reference", label: "Section", kind: "text", hint: "the clause's own number or heading, e.g. \"Section 14.1\"" },
      { key: "clause", label: "Clause", kind: "clause", tango: ["Clauses (Subletting)", "Comments"], hint: "the core of the subletting and assignment clause, word for word: the sentence or subsection that restricts or permits it, and any carve-out (e.g. for franchisees) as its own part joined with ..." },
    ],
  },
  {
    id: "holdover", label: "Holdover", repeat: false,
    sort: "deals with the tenant staying on after the term ends",
    hint: "the clause on the tenant staying on after the term ends",
    fields: [
      { key: "in_lease", label: "Clause in the document", kind: "yesno", tango: ["Clauses (Holdover)", "Exists in Lease"], hint: "whether the document has a holdover clause" },
      { key: "reference", label: "Section", kind: "text", hint: "the clause's own number or heading, e.g. \"Section 22.1\"" },
      { key: "clause", label: "Clause", kind: "clause", tango: ["Clauses (Holdover)", "Comments"], hint: "the clause, word for word" },
    ],
  },
];

export const SECTION_IDS = SECTIONS.map((s) => s.id);
export const sectionDef = (id: string): SectionDef | undefined => SECTIONS.find((s) => s.id === id);
export const fieldDef = (sid: string, key: string): FieldDef | undefined => sectionDef(sid)?.fields.find((f) => f.key === key);
