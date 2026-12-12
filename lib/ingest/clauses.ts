import { pageLines, type PdfPage } from "./pdf";

export type RawClause = { label: string; page: number; text: string };

/**
 * Numbered headings: "3. Platform Fee", "2.1 Term", "Section 4 Usage",
 * "Schedule A - Fees". Anything else becomes body text of the current clause.
 */
const HEADING = /^(?:(Section)\s+)?(\d+(?:\.\d+)*)\.?\s+([A-Z][A-Za-z0-9 ,&'()\/\-]{2,80})$/;
const SCHEDULE = /^(Schedule\s+[A-Z])\b[.:\-\s]*(.*)$/i;

export function isHeading(line: string): boolean {
  return HEADING.test(line) || SCHEDULE.test(line);
}

function normalizeHeading(line: string): string {
  const schedule = SCHEDULE.exec(line);
  if (schedule) {
    const rest = (schedule[2] ?? "").trim();
    return rest ? `${titleCase(schedule[1]!)} - ${rest}` : titleCase(schedule[1]!);
  }
  const m = HEADING.exec(line);
  if (!m) return line;
  const number = m[2]!;
  const title = m[3]!.trim();
  return `${number}. ${title}`;
}

function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(" ")
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export type SplitResult = {
  clauses: RawClause[];
  strategy: "headings" | "pages";
};

/**
 * Split contract text into clauses by numbered headings, tracking the page each
 * clause starts on. Falls back to one clause per page when the document has no
 * recognisable numbered structure.
 */
export function splitClauses(pages: PdfPage[]): SplitResult {
  type HeadingHit = { label: string; page: number; lineIndexWithinPage: number };
  const hits: HeadingHit[] = [];

  for (const page of pages) {
    const lines = pageLines(page.text);
    lines.forEach((line, idx) => {
      if (isHeading(line)) hits.push({ label: normalizeHeading(line), page: page.page, lineIndexWithinPage: idx });
    });
  }

  if (hits.length < 2) {
    const clauses = pages
      .map((p) => ({ label: `Page ${p.page}`, page: p.page, text: p.text.trim() }))
      .filter((c) => c.text.length > 0);
    return { clauses, strategy: "pages" };
  }

  // Build a flat list of (page, line) so clause bodies can span page breaks.
  const flat: Array<{ page: number; line: string }> = [];
  for (const page of pages) {
    for (const line of pageLines(page.text)) flat.push({ page: page.page, line });
  }

  const starts: Array<{ label: string; index: number; page: number }> = [];
  let cursor = 0;
  for (const hit of hits) {
    // Find the heading line at/after the cursor (labels repeat only rarely).
    for (let i = cursor; i < flat.length; i++) {
      const f = flat[i]!;
      if (f.page === hit.page && isHeading(f.line) && normalizeHeading(f.line) === hit.label) {
        starts.push({ label: hit.label, index: i, page: hit.page });
        cursor = i + 1;
        break;
      }
    }
  }

  const clauses: RawClause[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i]!;
    const end = starts[i + 1]?.index ?? flat.length;
    const body = flat
      .slice(start.index, end)
      .map((f) => f.line)
      .join("\n")
      .trim();
    clauses.push({ label: dedupeLabel(start.label, clauses), page: start.page, text: body });
  }

  return { clauses: clauses.filter((c) => c.text.length > 0), strategy: "headings" };
}

function dedupeLabel(label: string, existing: RawClause[]): string {
  if (!existing.some((c) => c.label === label)) return label;
  let n = 2;
  while (existing.some((c) => c.label === `${label} (${n})`)) n++;
  return `${label} (${n})`;
}
