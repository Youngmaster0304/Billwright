import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import fs from "node:fs/promises";
import path from "node:path";
import { extractPdfPages } from "../lib/ingest/pdf";
import { splitClauses } from "../lib/ingest/clauses";

async function main() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const blocks = [
    {
      h: "ENTERPRISE MASTER SERVICES AGREEMENT",
      p: [
        'This Enterprise Master Services Agreement ("Agreement") is entered into between Vanguard Cloud Systems, Inc. ("Vanguard") and Meridian FinTech Ltd. ("Customer"), effective February 1, 2026.',
      ],
    },
    {
      h: "1. Parties",
      p: [
        'Vanguard Cloud Systems, Inc., a Delaware corporation located at 550 Howard Street, San Francisco, CA ("Vendor"), and Meridian FinTech Ltd., a private limited company registered in London, United Kingdom ("Customer").',
      ],
    },
    {
      h: "2. Term",
      p: [
        "The Term begins on February 1, 2026 and continues for twelve (12) months through January 31, 2027. All invoices are payable net thirty (30) days from the invoice date.",
      ],
    },
    {
      h: "3. Platform Fee",
      p: [
        "Customer shall pay a base platform fee of $3,000 per month for months one through three of the Term, increasing to $5,500 per month from month four onward for the remainder of the Term. The platform fee is billed monthly in advance.",
      ],
    },
    {
      h: "4. Usage Fees",
      p: [
        "Metered usage of events_processed is billed monthly in arrears on a graduated tier basis: the first 50,000 events at $0.005 per event; the next 250,000 events at $0.003 per event; and all events above 300,000 at $0.0015 per event.",
      ],
    },
    {
      h: "5. Prepaid Commitment",
      p: [
        "Customer commits to a prepaid credit of $1,500 valid for twelve (12) months from February 1, 2026 through January 31, 2027, applicable to metered usage only. The prepaid credit may not be applied to the platform fee.",
      ],
    },
    {
      h: "6. Payment",
      p: [
        "All amounts are denominated in US dollars (USD) and payable via card or bank transfer on Stripe Hosted Invoice Page.",
      ],
    },
    {
      h: "7. Signatures",
      p: [
        "Signed for Vanguard Cloud Systems, Inc.: /s/ Elena Rostova, VP Finance. Signed for Meridian FinTech Ltd.: /s/ Marcus Vance, CFO.",
      ],
    },
  ];

  let page = doc.addPage([612, 792]);
  let y = 740;
  const wrap = (txt: string, f: typeof font, sz: number, maxW: number) => {
    const words = txt.split(" ");
    const lines: string[] = [];
    let cur = "";
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, sz) > maxW) {
        lines.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) lines.push(cur);
    return lines;
  };

  for (const b of blocks) {
    if (y < 140) {
      page = doc.addPage([612, 792]);
      y = 740;
    }
    page.drawText(b.h, { x: 54, y, size: 12, font: bold, color: rgb(0.1, 0.2, 0.35) });
    y -= 20;
    for (const para of b.p) {
      for (const line of wrap(para, font, 10.5, 504)) {
        page.drawText(line, { x: 54, y, size: 10.5, font, color: rgb(0.12, 0.15, 0.2) });
        y -= 15;
      }
      y -= 8;
    }
    y -= 6;
  }

  const bytes = await doc.save();
  const outPath = path.join(process.cwd(), "samples", "contract-custom-judge.pdf");
  await fs.writeFile(outPath, bytes);
  const pages = await extractPdfPages(new Uint8Array(bytes));
  const split = splitClauses(pages);
  console.log("Saved:", outPath, "bytes:", bytes.length, "pages:", pages.length, "clauses:", split.clauses.length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
