import "dotenv/config";
import Stripe from "stripe";
import { getEnv, assertTestMode } from "../lib/env";

/**
 * Phase 0 probe: verify every Stripe capability Billwright depends on against the
 * real sandbox. Prints a pass/fail table and exits non-zero if a required step fails.
 *
 * Run: npm run probe
 */

type Result = { step: string; ok: boolean; detail: string };
const results: Result[] = [];

async function step(name: string, fn: () => Promise<string>): Promise<void> {
  process.stdout.write(`… ${name}\n`);
  try {
    results.push({ step: name, ok: true, detail: await fn() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    results.push({ step: name, ok: false, detail: message.slice(0, 300) });
  }
}

async function main() {
  const env = getEnv();
  assertTestMode(env.STRIPE_SECRET_KEY);
  if (!env.STRIPE_SECRET_KEY) {
    console.error("STRIPE_SECRET_KEY is empty. Probe needs a sandbox test key.");
    process.exit(2);
  }

  const stripe = new Stripe(env.STRIPE_SECRET_KEY, { appInfo: { name: "billwright-probe" } });
  const stamp = Date.now();
  const cleanup: Array<() => Promise<unknown>> = [];
  const T0 = new Date(Date.now() - 300_000);
  const ts = (d: Date) => Math.floor(d.getTime() / 1000);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const addMonths = (d: Date, n: number) => {
    const x = new Date(d);
    x.setUTCMonth(x.getUTCMonth() + n);
    return x;
  };

  let customerId = "";
  let meterId = "";
  let priceId = "";
  let clockId = "";
  let scheduleId = "";

  await step("billing.meters.create (sum aggregation)", async () => {
    const meter = await stripe.billing.meters.create({
      display_name: `billwright probe ${stamp}`,
      event_name: `billwright_probe_${stamp}`,
      default_aggregation: { formula: "sum" },
      customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
      value_settings: { event_payload_key: "value" },
    });
    meterId = meter.id;
    cleanup.push(() => stripe.billing.meters.deactivate(meterId));
    return meter.id;
  });

  await step("testClocks.create at a frozen time", async () => {
    const clock = await stripe.testHelpers.testClocks.create({
      frozen_time: ts(T0),
      name: `billwright probe ${stamp}`,
    });
    clockId = clock.id;
    cleanup.push(() => stripe.testHelpers.testClocks.del(clockId));
    return `${clock.id} status=${clock.status}`;
  });

  await step("customers.create on the test clock (email required for send_invoice)", async () => {
    const customer = await stripe.customers.create(
      { name: "Probe Buyer GmbH", email: `probe-${stamp}@example.com`, test_clock: clockId },
      { idempotencyKey: `probe-customer-${stamp}` },
    );
    customerId = customer.id;
    return customer.id;
  });

  await step("prices.create metered graduated tiered", async () => {
    const price = await stripe.prices.create({
      currency: "usd",
      product_data: { name: `billwright probe usage ${stamp}` },
      billing_scheme: "tiered",
      tiers_mode: "graduated",
      recurring: { interval: "month", usage_type: "metered", meter: meterId },
      tiers: [
        { up_to: 100000, unit_amount_decimal: "0.4" },
        { up_to: 500000, unit_amount_decimal: "0.3" },
        { up_to: "inf", unit_amount_decimal: "0.2" },
      ],
    });
    priceId = price.id;
    const expanded = await stripe.prices.retrieve(price.id, { expand: ["tiers"] });
    return `${price.id} tiers=${expanded.tiers?.length ?? 0}`;
  });

  await step("prices.create licensed monthly (platform fee)", async () => {
    const price = await stripe.prices.create({
      currency: "usd",
      product_data: { name: `billwright probe platform ${stamp}` },
      unit_amount: 200000,
      recurring: { interval: "month" },
    });
    return price.id;
  });

  await step("subscriptionSchedules.create (send_invoice, net 30)", async () => {
    const platformPrice = await stripe.prices.create({
      currency: "usd",
      product_data: { name: `billwright probe fee ${stamp}` },
      unit_amount: 200000,
      recurring: { interval: "month" },
    });
    const schedule = await stripe.subscriptionSchedules.create({
      customer: customerId,
      start_date: ts(T0),
      end_behavior: "cancel",
      default_settings: {
        collection_method: "send_invoice",
        invoice_settings: { days_until_due: 30 },
      },
      phases: [
        {
          items: [{ price: platformPrice.id, quantity: 1 }, { price: priceId }],
          duration: { interval: "month", interval_count: 2 },
        },
      ],
    });
    scheduleId = schedule.id;
    return `${schedule.id} status=${schedule.status} sub=${schedule.subscription}`;
  });

  await step("billing.creditGrants.create scoped to the metered price", async () => {
    const grant = await stripe.billing.creditGrants.create({
      customer: customerId,
      amount: { type: "monetary", monetary: { value: 1000, currency: "usd" } },
      applicability_config: { scope: { price_type: "metered" } },
      category: "promotional",
      name: `probe credit ${stamp}`,
      expires_at: ts(addMonths(T0, 12)),
    });
    return `${grant.id} expires=${grant.expires_at}`;
  });

  await step("billing.meterEvents.create (value as string, timestamp at clock time)", async () => {
    const ev = await stripe.billing.meterEvents.create({
      event_name: `billwright_probe_${stamp}`,
      identifier: `probe-${stamp}-m1`,
      payload: { value: "80000", stripe_customer_id: customerId },
      timestamp: ts(T0),
    });
    return ev.identifier;
  });

  await step("meter event aggregation becomes visible", async () => {
    for (let i = 0; i < 60; i++) {
      const summaries = await stripe.billing.meters.listEventSummaries(meterId, {
        customer: customerId,
        start_time: ts(T0),
        end_time: ts(new Date(Date.now() + 60_000)),
      });
      const total = summaries.data.reduce((a, s) => a + (s.aggregated_value ?? 0), 0);
      if (total >= 80000) return `sum=${total} after ${i + 1} polls`;
      await sleep(2000);
    }
    throw new Error("meter summary never reflected the event within 120s");
  });

  await step("testClocks.advance + poll until ready", async () => {
    await stripe.testHelpers.testClocks.advance(clockId, { frozen_time: ts(addMonths(T0, 1)) });
    for (let i = 0; i < 240; i++) {
      const clock = await stripe.testHelpers.testClocks.retrieve(clockId);
      if (clock.status === "ready") return `ready after ${i + 1} polls`;
      await sleep(1000);
    }
    throw new Error("clock did not become ready within 240s");
  });

  await step("invoice generated at the boundary with fee + prior usage", async () => {
    for (let i = 0; i < 30; i++) {
      const invoices = await stripe.invoices.list({ customer: customerId, limit: 10 });
      const withUsage = invoices.data.find((inv) => inv.lines.data.some((l) => l.amount > 200000));
      if (withUsage) return `${withUsage.id} status=${withUsage.status} total=${withUsage.total}`;
      await sleep(2000);
    }
    throw new Error("no invoice with usage appeared");
  });

  await step("invoices.createPreview", async () => {
    const subs = await stripe.subscriptions.list({ customer: customerId, limit: 1 });
    const sub = subs.data[0];
    if (!sub) throw new Error("no subscription created by the schedule");
    const preview = await stripe.invoices.createPreview({
      customer: customerId,
      subscription: sub.id,
    });
    return `${preview.id ?? "preview"} total=${preview.total} lines=${preview.lines.data.length}`;
  });

  await step("cleanup: delete test clock", async () => {
    for (const fn of cleanup.reverse()) {
      try {
        await fn();
      } catch {
        // best-effort cleanup
      }
    }
    return "done";
  });

  console.log("\nSTRIPE PROBE RESULTS\n");
  const width = Math.max(...results.map((r) => r.step.length));
  for (const r of results) {
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.step.padEnd(width)}  ${r.detail}`);
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
