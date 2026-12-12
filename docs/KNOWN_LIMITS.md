# Known limits: plan vs. real Stripe sandbox

This file records every place where Billwright's implementation differs from the
original build plan, and why. Findings below were produced by `npm run probe` and
the `scripts/explore*.ts` experiments against test-mode Stripe (`acct_1UlSUY...`).

## 1. Subscription schedules: `collection_method` lives in `default_settings`

**Plan:** `subscriptionSchedules.create({ collection_method, days_until_due, phases })`.

**Reality:** the API rejects `collection_method` and `days_until_due` as top-level
parameters (`parameter_unknown`). Net terms must be set through:

```ts
default_settings: {
  collection_method: "send_invoice",
  invoice_settings: { days_until_due: 30 },
}
```

Also, phase length uses `duration: { interval: "month", interval_count: N }`; the
older `iterations` parameter is rejected in API version `2025-10-29.clover`.

`send_invoice` additionally requires the customer to have a valid email address.

## 2. Meter event timestamps and test clocks (the important one)

Meter events have two hard timestamp rules:

1. `timestamp` must be **at or before the test clock's frozen time** (error:
   "The event timestamp cannot be in future").
2. `timestamp` must be **no more than 35 days before real wall-clock now**
   (error: "The event timestamp cannot be more than 35 days in past").

A historical clock (e.g. frozen 4 months ago) therefore cannot receive usage for
its early months: there is no timestamp that is both inside that month and inside
the last 35 days.

**Adaptation:** Billwright simulates *forward* from now. The clock starts at
`max(contract_start, now - 5 minutes)` and advances month by month into the
near future. Each usage event is timestamped at that month's boundary, which is
`<= clock.frozen_time` and never older than 35 days. Stripe attributes usage by
event timestamp, verified: a 620,000-call month split into 100k/400k/120k across
the three graduated tiers and billed $1,840.00, matching the calculator.

Consequence: the demo's simulated invoices carry future dates relative to real
time. The contract's *logical* month index (1..4) is what the UI and diff use; the
real timestamps are shown in the invoice detail. This is a sandbox limitation,
not a contract limitation.

## 3. Meter aggregation is asynchronous

`billing.meterEvents.create` returns immediately. The event only appears in
`billing.meters.listEventSummaries` after tens of seconds (observed 5-60s), and
the invoice will show 0 usage if you advance the clock too early. The simulator
polls event summaries until the expected cumulative value is visible (up to
2 minutes) before advancing the clock.

## 4. Test clock advancement is slow and asynchronous

`testClocks.advance` returns before the clock is ready. Advancing one month and
letting Stripe create and finalize invoices can take 30-180 seconds. The
simulator polls `testClocks.retrieve` until `status === "ready"` (up to 4
minutes per month), which is why simulation runs as a background job with UI
polling rather than in a request.

Invoices at a boundary can be briefly `draft` even with `send_invoice`. The
simulator polls until the invoice is `open`/`paid` and calls
`invoices.finalizeInvoice` if it stays draft.

## 5. Credit grants: `expires_at` is opt-in and must be set explicitly

`billing.creditGrants.create` accepts `expires_at`; when omitted the grant never
expires (`expires_at: null`). Billwright always sets it from the contract's
`valid_to`. Scope `applicability_config.scope.price_type = "metered"` is accepted
and is what keeps credits off the platform fee. (Full drawdown across invoices is
verified in the simulation; see `docs/DEMO.md` and the `simulations` table.)

## 6. Price tiers are not returned unless expanded

`prices.create` / `prices.retrieve` return `tiers: undefined` by default. Use
`expand: ["tiers"]` when reading tiers back (the probe does).

## 7. Invoice cadence confirmed

The plan's timing model matches Stripe exactly in test mode:

- Invoice 1 (day 1): platform fee only, `open`.
- Invoice 2 (month 2 start): platform fee for month 2 + metered usage for month 1.
- Invoices are created in advance for the fee and in arrears for usage, because
  the licensed price bills in advance and the metered price bills in arrears.

No change to the calculator's model was needed.

## 8. No Anthropic credential on this machine

The extractor is written against the Anthropic SDK (`ANTHROPIC_MODEL`, default
`claude-sonnet-5-5`). This environment has no `ANTHROPIC_API_KEY`; an
OpenRouter-compatible fallback is implemented. The recorded fixture
(`fixtures/extraction-clean.json`, `USE_RECORDED_EXTRACTION=true`) makes the demo
fully deterministic offline. The verbatim-quote validator is independent of the
provider.

## 9. Stripe CLI is not installed

`npm run stripe:listen` is defined, but the `stripe` binary must be installed
(`https://docs.stripe.com/stripe-cli`) and `STRIPE_WEBHOOK_SECRET` filled from
its output. Without the CLI, the app still records invoice state from the
simulation and from the polling reconciler; the `/vendor/events` feed shows both
webhook deliveries and local reconciliation events.

## Credit grants and meter uniqueness (verified live, Dec 2026)

- Credit grant `amount.monetary.value` is in **minor units** (cents): $1,000 of
  prepaid credit is `value: 100000`, not `1000`.
- A credit grant is not represented as an invoice discount on this API version:
  `total_discount_amounts` stays empty. The applied amount appears in
  `total_pretax_credit_amounts` and as the gap between the line sum and
  `invoice.total`. The simulator derives the `credit` line from that gap so the
  line always reconciles with the charged total.
- Because the simulation clock starts at real "now", grant expiry is shifted by
  the contract-relative validity duration (12 months from the simulated start);
  using the contract's calendar `valid_to` directly made the grant already
  expired in simulation.
- Meter `event_name`s are account-global and remain active after a test clock is
  deleted, and meter-event `identifier`s must be unique per run. Both are
  namespaced by test clock id (`meterEventName` in `lib/stripe/provision.ts` is
  the single source of truth).
- Idempotency keys are likewise scoped to the test clock, since each run freezes
  a new clock with different parameters under the same contract/version.

## How to launch for real

1. Use a Stripe **test-mode** secret key (`sk_test_...`). The app refuses live keys.
2. Run `docker compose up -d`, set `DATABASE_URL`, run `npm run db:migrate`.
3. Set `STRIPE_WEBHOOK_SECRET` from `stripe listen`; run `npm run stripe:listen`.
4. Set an LLM key (`ANTHROPIC_API_KEY` recommended) or leave
   `USE_RECORDED_EXTRACTION=true`.
5. `npm run seed`, `npm run dev`.
6. For production (out of hackathon scope): live keys, a real job queue, object
   storage for PDFs, and Stripe Connect only if you need marketplace payouts.
