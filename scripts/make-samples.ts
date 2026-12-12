import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Generates the sample contracts used by the demo and tests.
 * Clean = golden terms. Trap = same deal, ambiguous/overridden wording.
 */

type Block = { heading?: string; paragraphs: string[] };

const CLEAN_PAGE_1: Block[] = [
  {
    heading: "MASTER SERVICES AGREEMENT",
    paragraphs: [
      "This Master Services Agreement is entered into between Northwind Analytics, Inc. (\"Northwind\") and Helios Retail GmbH (\"Customer\"), effective as of the Effective Date below.",
    ],
  },
  {
    heading: "1. Parties",
    paragraphs: [
      "Northwind Analytics, Inc., a Delaware corporation with offices at 400 Market Street, San Francisco, CA (\"Northwind\"), and Helios Retail GmbH, a German limited liability company with offices in Munich (\"Customer\").",
    ],
  },
  {
    heading: "2. Term",
    paragraphs: [
      "The Term begins on January 1, 2026 and continues for twelve (12) months. Invoices are due net thirty (30) days from the invoice date.",
    ],
  },
  {
    heading: "3. Platform Fee",
    paragraphs: [
      "Customer shall pay a platform fee of $2,000 per month for the first two months of the Term, increasing to $4,000 per month from month three onward for the remainder of the Term. The platform fee is billed monthly in advance.",
    ],
  },
];

const CLEAN_PAGE_2: Block[] = [
  {
    heading: "4. Usage Fees",
    paragraphs: [
      "Usage of the Northwind API is billed monthly in arrears on a graduated tier basis: first 100,000 API calls at $0.004 per call; the next 400,000 API calls at $0.003 per call; and all API calls above 500,000 at $0.002 per call.",
    ],
  },
  {
    heading: "5. Prepaid Commitment",
    paragraphs: [
      "Customer commits to a prepaid credit of $1,000 valid for twelve (12) months, applicable to metered usage only, drawn down before any usage invoice is charged. The credit may not be applied to the platform fee.",
    ],
  },
  {
    heading: "6. Payment",
    paragraphs: [
      "Invoices are payable in US dollars by card or bank transfer. Late amounts accrue interest at 1% per month.",
    ],
  },
  {
    heading: "7. Signature",
    paragraphs: [
      "Signed for Northwind Analytics, Inc. /s/ Dana Whitfield, CFO. Signed for Helios Retail GmbH /s/ Lukas Brandt, Managing Director.",
    ],
  },
];

const TRAP_PAGE_1: Block[] = [
  {
    heading: "MASTER SERVICES AGREEMENT - AMENDED",
    paragraphs: [
      "This Master Services Agreement is entered into between Northwind Analytics, Inc. (\"Northwind\") and Helios Retail GmbH (\"Customer\"), effective as of the Effective Date below.",
    ],
  },
  {
    heading: "1. Parties",
    paragraphs: [
      "Northwind Analytics, Inc. and Helios Retail GmbH, Munich, Germany.",
    ],
  },
  {
    heading: "2. Term",
    paragraphs: [
      "The Term begins on January 1, 2026 and continues for twelve (12) months. Invoices are due net thirty (30) days.",
    ],
  },
  {
    heading: "3. Platform Fee",
    paragraphs: [
      "For the first sixty (60) days the platform fee is $2,000 per month. Thereafter the platform fee is $4,000 per month, subject to the amendment on page 3.",
    ],
  },
  {
    heading: "4. Usage Fees",
    paragraphs: [
      "Usage is billed in arrears. Calls above 100,000 are charged at $0.003 per call, and very high volumes may receive further discounts at Northwind's discretion. The parties intend a graduated structure but the exact tier table is set out in the order form.",
    ],
  },
];

const TRAP_PAGE_2: Block[] = [
  {
    heading: "5. Prepaid Commitment",
    paragraphs: [
      "Customer has prepaid $1,000. The prepaid amount may be applied against fees under this Agreement as Northwind determines, and the parties acknowledge that the treatment of the credit is to be confirmed.",
    ],
  },
  {
    heading: "6. Signature",
    paragraphs: [
      "Signed for Northwind Analytics, Inc. /s/ Dana Whitfield, CFO. Signed for Helios Retail GmbH /s/ Lukas Brandt, Managing Director.",
    ],
  },
];

const TRAP_PAGE_3: Block[] = [
  {
    heading: "AMENDMENT NO. 1",
    paragraphs: [
      "This Amendment No. 1 is entered into between Northwind Analytics, Inc. and Helios Retail GmbH and amends the Master Services Agreement dated January 1, 2026.",
    ],
  },
  {
    heading: "A. Platform Fee",
    paragraphs: [
      "Solely for the first sixty (60) days, the platform fee is $2,000 per month. From day sixty-one (61), the platform fee is $4,000 per month. This Amendment overrides the fee language on page 1.",
    ],
  },
  {
    heading: "B. Usage Rates",
    paragraphs: [
      "The graduated tiers are: first 100,000 calls at $0.004; next 400,000 calls at $0.003; above 500,000 calls at $0.002.",
    ],
  },
  {
    heading: "C. Prepaid Credit",
    paragraphs: [
      "The $1,000 prepaid credit expires twelve (12) months after the Effective Date and may be applied to metered usage only.",
    ],
  },
];

async function render(pathname: string, pages: Block[][], title: string) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(title);
  doc.setAuthor("Billwright sample generator");

  for (const blocks of pages) {
    const page = doc.addPage([612, 792]);
    const margin = 64;
    let y = 792 - margin;
    const maxWidth = 612 - margin * 2;

    for (const block of blocks) {
      if (block.heading) {
        const size = block.heading === block.heading.toUpperCase() ? 12 : 11;
        y -= 8;
        page.drawText(block.heading, { x: margin, y, size, font: bold, color: rgb(0.11, 0.14, 0.19) });
        y -= 20;
      }
      for (const paragraph of block.paragraphs) {
        const lines = wrap(paragraph, font, 10.5, maxWidth);
        for (const line of lines) {
          if (y < margin + 24) break;
          page.drawText(line, { x: margin, y, size: 10.5, font, color: rgb(0.16, 0.19, 0.23) });
          y -= 15;
        }
        y -= 6;
      }
      y -= 6;
    }
  }

  const bytes = await doc.save();
  await fs.mkdir(path.dirname(pathname), { recursive: true });
  await fs.writeFile(pathname, bytes);
  return pathname;
}

function wrap(text: string, font: { widthOfTextAtSize: (t: string, s: number) => number }, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

async function main() {
  const root = process.cwd();
  await render(path.join(root, "samples", "contract-clean.pdf"), [CLEAN_PAGE_1, CLEAN_PAGE_2], "Northwind Analytics MSA - Helios Retail GmbH");
  await render(path.join(root, "samples", "contract-trap.pdf"), [TRAP_PAGE_1, TRAP_PAGE_2, TRAP_PAGE_3], "Northwind Analytics MSA (Trap) - Helios Retail GmbH");

  const usage = {
    "1": { api_calls: 80000 },
    "2": { api_calls: 150000 },
    "3": { api_calls: 620000 },
  };
  await fs.writeFile(path.join(root, "samples", "usage.json"), JSON.stringify(usage, null, 2) + "\n");

  const expected = {
    currency: "usd",
    invoices: [
      { index: 1, total_cents: 200000 },
      { index: 2, total_cents: 200000 },
      { index: 3, total_cents: 400000 },
      { index: 4, total_cents: 571000 },
    ],
  };
  await fs.writeFile(path.join(root, "samples", "expected.json"), JSON.stringify(expected, null, 2) + "\n");

  console.log("Wrote samples/contract-clean.pdf, samples/contract-trap.pdf, samples/usage.json, samples/expected.json");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
