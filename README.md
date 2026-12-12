# Billwright

**Contract → verified Stripe billing.**

Billwright reads a signed B2B contract, sets up the customer's Stripe billing
from it, proves the setup is correct on a Stripe test clock, and lets the buyer
question each invoice line before the invoice is final.

> **The trust rule:** the LLM only extracts terms. All money math is plain code.
> Stripe's result and an independent calculator must agree, or activation is
> blocked.

Built for the Stripe **"Make it Count"** hackathon, **Track 1 (Usage-Based)**.
Stripe sandbox and test cards only — the app refuses to start with a live key.
Customers are global B2B vendors, not domestic Indian use cases.

Full diagram pack (9 pages): [`docs/architecture.pdf`](docs/architecture.pdf).
The same diagrams are embedded below as Mermaid (rendered natively on GitHub).

## Contents

- [How it works](#how-it-works)
- [System architecture](#system-architecture)
- [User flow](#user-flow)
- [Activation workflow (the gate)](#activation-workflow-the-gate)
- [LLM provider fallback](#llm-provider-fallback)
- [Invoice preview & dispute sequence](#invoice-preview--dispute-sequence)
- [Database schema](#database-schema)
- [Billing timing & expected invoices](#billing-timing--expected-invoices)
- [Run locally](#run-locally)
- [Demo walkthrough](#demo-walkthrough)
- [Verification](#verification)
- [Stack & layout](#stack--layout)
- [Known limits](#known-limits)

## How it works

1. **Upload** a signed contract PDF. Billwright extracts page-numbered text and
   splits it into numbered clauses.
2. **Extract** billing terms with an LLM. Every term must cite a clause and a
   **verbatim quote** that is found in that clause on that page, or validation
   fails and the next provider is tried. The vendor reviews/edits terms next to
   the source PDF; edits create a new plan version.
3. **Provision** Stripe objects from the verified terms: customer, platform and
   metered products/prices (graduated tiers), billing meters, a subscription
   schedule (fee phases, `send_invoice` + days-until-due), and a prepaid credit
   grant scoped to metered usage. Every object is recorded with its clause.
4. **Simulate** on a Stripe test clock: send usage, advance month by month, read
   previews and invoices.
5. **Verify (the gate):** an independent calculator — which shares **no code**
   with the extractor or Stripe modules — computes the expected invoices from
   the same terms. Stripe and calculator are diffed line by line. Any mismatch
   blocks activation and shows expected vs. Stripe with the clause behind the
   line.
6. **Activate** (only after a clean passing simulation on the current plan
   version), then the buyer portal opens: invoice preview with a clause quote
   behind every line, per-line disputes, and payment on Stripe's hosted page.
   Disputes are rechecked against the clause + calculator; accepted disputes
   correct a draft invoice (negative item) or issue a credit note on a
   finalized invoice.

## System architecture

One Next.js app with API routes and in-process jobs, one Postgres database,
Stripe in the sandbox. The calculator shares no code with the extractor or
Stripe modules — that independence is what makes the gate meaningful.

```mermaid
flowchart TB
    subgraph FE["Frontend (Next.js)"]
        VC["Vendor console<br/>contracts · simulation · disputes · events"]
        BP["Buyer portal<br/>invoice preview · disputes · pay"]
    end

    subgraph BE["Backend (API routes + jobs)"]
        ING["Ingest<br/>PDF text + clauses"]
        EXT["Extractor<br/>LLM provider router"]
        VAL["Validator<br/>zod + verbatim quote check"]
        SIM["Simulator<br/>test-clock runner"]
        PROV["Provisioner<br/>terms → Stripe objects"]
        PREV["Preview + disputes"]
        CALC["Calculator<br/>pure code, independent"]
        GATE{"Gate: all lines match?"}
        WH["Webhook handler<br/>signature + idempotency"]
    end

    subgraph DATA["Data"]
        PDFS[("PDF storage")]
        PG[("Postgres")]
    end

    subgraph EXTX["External"]
        STRIPE["Stripe sandbox<br/>Billing · test clocks · Invoicing"]
        LLMS["LLM providers<br/>OpenRouter · NVIDIA · Gemini · Groq"]
    end

    VC -- "upload PDF" --> ING
    VC -- "run simulation" --> SIM
    VC -- "activate (verified only)" --> PROV
    BP --> PREV
    ING --> PDFS
    ING --> EXT
    EXT --> VAL
    VAL -- "billing plan" --> PG
    EXT -. "webhooks / API" .-> LLMS
    SIM -- "meter events, previews" --> STRIPE
    PROV --> STRIPE
    PREV -- "preview, fix draft, credit note" --> STRIPE
    STRIPE -- "webhooks" --> WH
    WH --> PG
    SIM --> GATE
    CALC --> GATE
    GATE -- "diff + verified" --> PG
    PREV -. "re-check line" .-> CALC
```

Key files: `lib/ingest/` (PDF + clauses), `lib/extract/` (schema, validator,
provider-router extractor), `lib/calc/invoice.ts` (independent calculator),
`lib/stripe/provision.ts` + `lib/stripe/simulate.ts`, `lib/jobs.ts` (background
jobs + persistence), `app/api/` (routes), `components/` (split PDF/terms view,
diff table, portal-facing chips).

## User flow

Two people use Billwright: the vendor's finance lead and the buyer's finance
contact. Activation is only reachable through a clean simulation.

```mermaid
flowchart TB
    subgraph VENDOR["Vendor finance lead"]
        A["Upload signed contract PDF"]
        B["Review extracted terms<br/>next to source clauses"]
        C["Run simulation<br/>on test clock"]
        D{"Matches contract?"}
        E["Activate billing"]
        F["Fix terms, see diff"]
        A --> B --> C --> D
        D -- "yes" --> E
        D -- "no" --> F
        F -.-> C
    end

    subgraph BUYER["Buyer finance contact"]
        G["Open invoice preview link"]
        H{"Question a line?"}
        I["Pay invoice (test card 4242…)"]
        J["Submit dispute with reason"]
        G --> H
        H -- "no" --> I
        H -- "yes" --> J
    end

    subgraph VREVIEW["Vendor review"]
        K["Review dispute with clause shown"]
        L["Draft corrected or<br/>credit note issued"]
        K --> L
    end

    E -- "usage flows in, invoice previewed" --> G
    J --> K
    L --> I
```

## Activation workflow (the gate)

Two independent paths — Stripe's simulated invoices and the calculator's
expected invoices — are compared line by line.

```mermaid
flowchart TB
    P["PDF text and clauses"]
    L["LLM extracts terms as JSON<br/>clause + verbatim quote"]
    V{"Valid?<br/>schema, sanity, quote found"}
    R["Vendor reviews and edits terms"]
    S1["Provision in Stripe<br/>on a test clock"]
    S2["Send usage, advance<br/>clock month by month"]
    S3["Read Stripe previews and invoices"]
    CALC["Calculator computes expected invoices<br/>(no Stripe, no LLM)"]
    G{"Every line matches?"}
    OK["Verified: activation allowed"]
    NO["Block activation<br/>show line + clause"]

    P --> L --> V
    V -- "no: retry once (next provider)" --> L
    V -- "yes" --> R
    R --> S1 --> S2 --> S3 --> G
    R --> CALC --> G
    G -- "yes" --> OK
    G -- "no" --> NO
    NO -. "fix terms" .-> R
```

**Error injection** (contract page buttons) deliberately mis-provisions Stripe
— moving a tier boundary, shifting the fee-ramp month, or widening the prepaid
credit to all prices — so the diff and the blocked gate can be seen without
touching real terms. Injection perturbs only the terms handed to Stripe, never
the calculator.

## LLM provider fallback

Extraction tries providers in the order set by `LLM_PROVIDER_ORDER`. A
provider's output is accepted only if it passes validation, so a weaker model
cannot slip bad terms through.

```mermaid
flowchart TB
    REQ["Extraction request (contract clauses)"]
    subgraph PROV["Providers, tried in order"]
        P1["1. OpenRouter (primary)"]
        P2["2. NVIDIA (primary)"]
        P3["3. Gemini (fallback)"]
        P4["4. Groq (fallback)"]
        P1 -- "error, timeout, rate limit, bad JSON" --> P2
        P2 --> P3 --> P4
    end
    VAL{"zod + sanity rules<br/>+ verbatim quote check"}
    OK["Billing plan saved<br/>(provider + model recorded)"]
    FAIL["Job failed: readable error to vendor"]

    REQ --> P1
    P1 -. "first valid JSON response" .-> VAL
    P2 -.-> VAL
    P3 -.-> VAL
    P4 -.-> VAL
    VAL -- "pass" --> OK
    VAL -- "fail: retry once with errors" --> REQ
    P4 -- "all failed" --> FAIL
```

Config: `LLM_PROVIDER_ORDER=openrouter,nvidia,gemini,groq` with
`OPENROUTER_API_KEY`, `NVIDIA_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, plus
one model-name variable per provider in `.env`. Anthropic is also supported
(`ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL`). With no key configured, set
`USE_RECORDED_EXTRACTION=true` to use `fixtures/extraction-clean.json`.

## Invoice preview & dispute sequence

Disputes resolve differently by invoice state: a draft is corrected by editing
its items; a finalized invoice gets a credit note (credit notes cannot be
created on drafts).

```mermaid
sequenceDiagram
    actor Buyer
    participant Portal
    participant Backend
    participant Stripe

    Buyer->>Portal: Open preview link
    Portal->>Backend: GET preview
    Backend->>Stripe: invoices.createPreview
    Stripe-->>Backend: lines and totals
    Backend-->>Portal: lines + clause quotes
    Buyer->>Portal: Question a line (reason)
    Portal->>Backend: POST dispute
    Backend->>Backend: re-check line with calculator
    alt draft invoice
        Backend->>Stripe: add negative invoice item
    else finalized invoice
        Backend->>Stripe: issue credit note
    end
    Stripe-->>Backend: webhook credit_note.created / invoice.finalized
    Backend-->>Portal: corrected preview
    Buyer->>Stripe: pay on hosted invoice page (test card)
    Stripe-->>Backend: webhook invoice.paid
    Backend-->>Portal: status: paid
```

## Database schema

Every Stripe object created and every simulated line keeps a pointer to the
contract clause behind it. The buyer portal explains each charge through
`invoice_lines.clause_label → clauses`.

**Contracts & extraction**

| Table | Key columns |
|---|---|
| `vendors` | `id`, `name` |
| `contracts` | `id`, `vendor_id`, `status`, `stripe_customer_id`, `test_clock_id`, `schedule_id`, `portal_token`, `pdf_path` |
| `clauses` | `id`, `contract_id`, `label`, `page`, `text` |
| `billing_plans` | `id`, `contract_id`, `version`, `terms` (jsonb), `extractor_model` |
| `stripe_objects` | `id`, `plan_id`, `kind`, `stripe_id`, `clause_label` |
| `simulations` | `id`, `contract_id`, `plan_version`, `passed`, `injected_error`, `ran_at` |
| `diff_lines` | `simulation_id`, `invoice_index`, `line_key`, `expected_cents`, `stripe_cents`, `clause_label`, `matched` |
| `usage_events` | `contract_id`, `meter_key`, `value`, `ts`, `stripe_identifier` |
| `jobs` | `id`, `kind`, `contract_id`, `status`, `error` |
| `audit_log` | `id`, `contract_id`, `actor`, `action`, `detail` |

**Invoicing & disputes**

| Table | Key columns |
|---|---|
| `invoices` | `id`, `contract_id`, `stripe_invoice_id`, `status`, `total_cents`, `hosted_url`, `period_start/end` |
| `invoice_lines` | `id`, `invoice_id`, `stripe_line_id`, `amount_cents`, `line_key`, `clause_label` |
| `disputes` | `id`, `invoice_line_id`, `reason`, `status`, `resolution` |
| `credit_notes` | `id`, `dispute_id`, `stripe_credit_note_id`, `amount_cents` |
| `webhook_events` | `stripe_event_id` (PK), `type`, `payload`, `processed_at` |

## Billing timing & expected invoices

The platform fee is billed **in advance**; metered usage is billed **in
arrears**. So invoice N holds the fee for month N plus usage from month N−1,
minus prepaid credit (applied to metered usage only).

| Invoice | Platform fee | Usage billed (prior month) | Credit applied | Total due |
|---|---|---|---|---|
| #1 | $2,000 | $0 | $0 | **$2,000** |
| #2 | $2,000 | $320 | −$320 | **$2,000** |
| #3 | $4,000 | $550 | −$550 | **$4,000** |
| #4 | $4,000 | $1,840 | −$130 | **$5,710** |

These are the calculator's expected values — and the values Stripe produced in
the live sandbox simulation (verified end-to-end). If Stripe differs, the
difference is recorded in `diff_lines`, not hidden.

**Demo contract assumptions**

- Platform fee: $2,000/month for months 1–2, then $4,000/month from month 3.
- Meter `api_calls`, graduated tiers: first 100,000 @ $0.004; next 400,000 @
  $0.003; above 500,000 @ $0.002.
- Usage fixture: month 1 = 80,000 calls ($320); month 2 = 150,000 ($550);
  month 3 = 620,000 ($1,840).
- Prepaid commitment: $1,000 credit, metered-usage only, valid 12 months.
  $130 remains after invoice #3 and is fully used on invoice #4.

## Run locally

Prerequisites: Node 20+, Docker (Postgres), Stripe sandbox test keys, and an
LLM key (or recorded mode).

```bash
npm install
cp .env.example .env     # STRIPE_SECRET_KEY=sk_test_…, DATABASE_URL, LLM keys
npm run db:up            # Postgres on :5433
npm run db:migrate
npm run seed             # demo contract (Helios Retail GmbH) + extracted plan
npm run dev              # http://localhost:3000 → redirects to vendor console
# production mode:
npm run build && npm start
```

Environment (see `.env.example`): `STRIPE_SECRET_KEY` (test only — live keys
are refused), `STRIPE_WEBHOOK_SECRET`, `DATABASE_URL`, `APP_URL`,
`ANTHROPIC_API_KEY`/`ANTHROPIC_MODEL`, `LLM_PROVIDER_ORDER` + per-provider
`*_API_KEY`/`*_BASE_URL`/`*_MODEL`, `USE_RECORDED_EXTRACTION`.

Webhooks (optional, for the live events feed and paid/credit-note updates):

```bash
npm run stripe:listen    # forwards to localhost:3000/api/webhooks/stripe
```

## Demo walkthrough

1. **Vendor console** `/vendor/contracts` — upload
   `samples/contract-clean.pdf` (or open the seeded contract). Extraction runs
   as a background job; the page polls it.
2. **Contract page** — PDF (framed at the cited page) beside the extracted
   terms. Click any clause chip to highlight its verbatim quote. Edit terms;
   saving creates plan v2, v3, …
3. **Run clean simulation** — provisions Stripe on a test clock, reports
   80k/150k/620k usage, advances month by month (~5–10 min; progress is
   polled). The diff table shows expected vs. Stripe per line with the clause.
   Try the injection buttons to watch the gate block.
4. **Activate billing** — enabled only after a clean pass on the current plan.
5. **Buyer portal** `/portal/<token>` (linked from the contract page) — every
   line shows its clause; dispute a line with a reason; pay via Stripe's
   hosted page with test card `4242 4242 4242 4242`.
6. **Vendor disputes** `/vendor/disputes` — each dispute shows the calculator
   recheck and clause quote. Accept → draft correction or Stripe credit note;
   reject → reason recorded. **Events** `/vendor/events` streams webhook
   effects live (SSE).
7. CLI equivalents: `npm run simulate:sample` (clean sandbox run against the
   golden fixture), `npm run simulate:trap <tier_boundary|ramp_month|credit_scope>`,
   `npm run probe` (live Stripe capability probe).

## Verification

```bash
npm test            # vitest — calculator goldens, schema/quote validation, PDF ingest
npm run typecheck   # tsc --noEmit (strict)
npm run build       # production build
npm run probe       # live sandbox capability probe
```

Verified live in the Stripe sandbox: clean simulation passes with all four
golden invoices matching the calculator exactly ($2,000 / $2,000 / $4,000 /
$5,710, credits −$320 / −$550 / −$130); real LLM extraction through the
provider router passes verbatim-quote validation.

## Stack & layout

Next.js (App Router, TypeScript, Tailwind), Postgres with Drizzle, Stripe
Billing (meters, meter events, graduated tiered prices, schedules, credit
grants), Stripe Invoicing (previews, draft items, credit notes, hosted pages),
test clocks, webhooks, zod validation, vitest. Background jobs are a Postgres
`jobs` table processed in-process (no Redis); the UI polls `/api/jobs/[id]`.

```
app/            routes: vendor console, buyer portal, API
components/     PdfViewer, TermsEditor, DiffTable, ClauseChip, JobProgress, EventFeed
lib/calc/       independent calculator (imports nothing from extract/stripe)
lib/extract/    terms schema + validator, LLM provider-router extractor
lib/ingest/     PDF text extraction, clause splitter
lib/stripe/     client, provisioner, test-clock simulator + differ
lib/jobs.ts     job processing + persistence glue
lib/disputes.ts dispute recheck + resolution (draft fix vs credit note)
db/             Drizzle schema, migrations, schema.sql, seed
samples/        contract-clean.pdf, contract-trap.pdf, usage/expected fixtures
fixtures/       recorded extraction (offline mode)
scripts/        probe, sample generation, migrate, CLI simulation
docs/           architecture.pdf, KNOWN_LIMITS.md
```

## Known limits

Real sandbox findings — forward-only test-clock simulation (meter events can't
be backdated), credit-grant representation on invoices, meter/event-name
uniqueness, the India-registered sandbox account requiring a customer address
for export invoices, Stripe CLI not required for the core flow — are documented
in [`docs/KNOWN_LIMITS.md`](docs/KNOWN_LIMITS.md). Hackathon scope is test mode
only; production would add live keys, a real job queue, and object storage for
PDFs.
