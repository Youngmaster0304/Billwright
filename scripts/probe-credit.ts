import "dotenv/config";
import Stripe from "stripe";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {});
const ts = (d: Date) => Math.floor(d.getTime() / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(...a);

async function main() {
  const stamp = Date.now();
  const T0 = new Date(Date.now() - 300_000);
  const addMonths = (d: Date, n: number) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; };
  const clock = await stripe.testHelpers.testClocks.create({ frozen_time: ts(T0) });
  const customer = await stripe.customers.create({ name: "Credit probe", email: `cp-${stamp}@example.com`, test_clock: clock.id });
  const meter = await stripe.billing.meters.create({
    display_name: `m ${stamp}`, event_name: `cp_${stamp}`,
    default_aggregation: { formula: "sum" },
    customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
    value_settings: { event_payload_key: "value" },
  });
  const usagePrice = await stripe.prices.create({
    currency: "usd", product_data: { name: "API calls" },
    billing_scheme: "tiered", tiers_mode: "graduated",
    recurring: { interval: "month", usage_type: "metered", meter: meter.id },
    tiers: [{ up_to: 100000, unit_amount_decimal: "0.4" }, { up_to: 500000, unit_amount_decimal: "0.3" }, { up_to: "inf", unit_amount_decimal: "0.2" }],
  });
  const feePrice = await stripe.prices.create({ currency: "usd", product_data: { name: "Fee" }, unit_amount: 200000, recurring: { interval: "month" } });
  const schedule = await stripe.subscriptionSchedules.create({
    customer: customer.id, start_date: ts(T0), end_behavior: "cancel",
    default_settings: { collection_method: "send_invoice", invoice_settings: { days_until_due: 30 } },
    phases: [{ items: [{ price: feePrice.id, quantity: 1 }, { price: usagePrice.id }], duration: { interval: "month", interval_count: 3 } }],
  });
  const grant = await stripe.billing.creditGrants.create({
    customer: customer.id,
    amount: { type: "monetary", monetary: { value: 1000, currency: "usd" } },
    applicability_config: { scope: { price_type: "metered" } },
    category: "promotional",
    name: "Prepaid",
    expires_at: ts(addMonths(T0, 12)),
  });
  log("grant", grant.id, JSON.stringify(grant.applicability_config));

  await stripe.billing.meterEvents.create({
    event_name: `cp_${stamp}`, identifier: `cp-${stamp}-1`,
    payload: { value: "80000", stripe_customer_id: customer.id }, timestamp: ts(T0),
  });
  for (let i = 0; i < 30; i++) {
    const s = await stripe.billing.meters.listEventSummaries(meter.id, { customer: customer.id, start_time: ts(T0), end_time: ts(new Date(Date.now() + 60_000)) });
    if (s.data.reduce((a, x) => a + (x.aggregated_value ?? 0), 0) >= 80000) break;
    await sleep(2000);
  }
  await stripe.testHelpers.testClocks.advance(clock.id, { frozen_time: ts(addMonths(T0, 1)) });
  for (let i = 0; i < 240; i++) {
    const c = await stripe.testHelpers.testClocks.retrieve(clock.id);
    if (c.status === "ready") break;
    await sleep(1000);
  }
  await sleep(5000);

  let invs = await stripe.invoices.list({ customer: customer.id, expand: ["data.lines", "data.total_discount_amounts"], limit: 10 });
  for (const i of invs.data.sort((a, b) => a.created - b.created)) {
    log("INV", i.id, i.status, "total", i.total, "subtotal", i.subtotal, "discounts", JSON.stringify(i.total_discount_amounts), "lines", JSON.stringify(i.lines.data.map((l) => [l.description, l.amount])), "url", i.hosted_invoice_url ? "yes" : "no");
  }
  const cust = await stripe.customers.retrieve(customer.id);
  log("balance", (cust as Stripe.Customer).balance);

  const inv2 = invs.data.find((i) => i.total === 232000 || i.status === "open" && i.id !== invs.data[0]?.id);
  const target = invs.data.find((i) => i.created > invs.data[0]!.created);
  if (target) {
    log("target", target.id, target.status, target.total);
    if (target.status === "draft") {
      const fin = await stripe.invoices.finalizeInvoice(target.id);
      log("finalized", fin.status, fin.total, JSON.stringify(fin.total_discount_amounts));
    }
  }
  const grants = await stripe.billing.creditGrants.list({ customer: customer.id });
  log("grant remaining", JSON.stringify(grants.data.map((g) => g.amount)));
  await stripe.testHelpers.testClocks.del(clock.id).catch(() => {});
  void schedule; void inv2;
}
main().catch((e) => { console.error(e.message); process.exit(1); });
