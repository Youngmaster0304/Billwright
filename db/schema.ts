import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const vendors = pgTable("vendors", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const contracts = pgTable(
  "contracts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    vendorId: uuid("vendor_id").references(() => vendors.id, { onDelete: "cascade" }),
    customerName: text("customer_name").notNull(),
    status: text("status").notNull().default("uploaded"),
    pdfPath: text("pdf_path"),
    pdfBase64: text("pdf_base64"),
    stripeCustomerId: text("stripe_customer_id"),
    testClockId: text("test_clock_id"),
    scheduleId: text("schedule_id"),
    portalToken: text("portal_token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("contracts_portal_token_idx").on(t.portalToken)],
);

export const clauses = pgTable("clauses", {
  id: uuid("id").primaryKey().defaultRandom(),
  contractId: uuid("contract_id")
    .notNull()
    .references(() => contracts.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  page: integer("page").notNull(),
  text: text("text").notNull(),
});

export const billingPlans = pgTable("billing_plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  contractId: uuid("contract_id")
    .notNull()
    .references(() => contracts.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  terms: jsonb("terms").notNull(),
  extractorModel: text("extractor_model").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const stripeObjects = pgTable("stripe_objects", {
  id: uuid("id").primaryKey().defaultRandom(),
  planId: uuid("plan_id")
    .notNull()
    .references(() => billingPlans.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  stripeId: text("stripe_id").notNull(),
  clauseLabel: text("clause_label"),
});

export const simulations = pgTable("simulations", {
  id: uuid("id").primaryKey().defaultRandom(),
  contractId: uuid("contract_id")
    .notNull()
    .references(() => contracts.id, { onDelete: "cascade" }),
  planVersion: integer("plan_version").notNull(),
  months: integer("months").notNull(),
  passed: boolean("passed").notNull().default(false),
  injectedError: text("injected_error"),
  ranAt: timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
});

export const diffLines = pgTable("diff_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  simulationId: uuid("simulation_id")
    .notNull()
    .references(() => simulations.id, { onDelete: "cascade" }),
  invoiceIndex: integer("invoice_index").notNull(),
  lineKey: text("line_key").notNull(),
  expectedCents: integer("expected_cents").notNull(),
  stripeCents: integer("stripe_cents").notNull(),
  clauseLabel: text("clause_label"),
  matched: boolean("matched").notNull(),
});

export const usageEvents = pgTable("usage_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  contractId: uuid("contract_id")
    .notNull()
    .references(() => contracts.id, { onDelete: "cascade" }),
  meterKey: text("meter_key").notNull(),
  value: integer("value").notNull(),
  ts: timestamp("ts", { withTimezone: true }).notNull(),
  stripeIdentifier: text("stripe_identifier"),
});

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contractId: uuid("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    stripeInvoiceId: text("stripe_invoice_id").notNull(),
    status: text("status").notNull(),
    totalCents: integer("total_cents").notNull().default(0),
    hostedUrl: text("hosted_url"),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
  },
  (t) => [uniqueIndex("invoices_stripe_id_idx").on(t.stripeInvoiceId)],
);

export const invoiceLines = pgTable("invoice_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  invoiceId: uuid("invoice_id")
    .notNull()
    .references(() => invoices.id, { onDelete: "cascade" }),
  stripeLineId: text("stripe_line_id").notNull(),
  description: text("description").notNull(),
  amountCents: integer("amount_cents").notNull(),
  clauseLabel: text("clause_label"),
  lineKey: text("line_key").notNull(),
});

export const disputes = pgTable("disputes", {
  id: uuid("id").primaryKey().defaultRandom(),
  invoiceLineId: uuid("invoice_line_id")
    .notNull()
    .references(() => invoiceLines.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("open"),
  resolution: text("resolution"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
});

export const creditNotes = pgTable("credit_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  disputeId: uuid("dispute_id")
    .notNull()
    .references(() => disputes.id, { onDelete: "cascade" }),
  stripeCreditNoteId: text("stripe_credit_note_id").notNull(),
  amountCents: integer("amount_cents").notNull(),
});

export const jobs = pgTable("jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(),
  contractId: uuid("contract_id").references(() => contracts.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("queued"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const webhookEvents = pgTable("webhook_events", {
  stripeEventId: text("stripe_event_id").primaryKey(),
  type: text("type").notNull(),
  payload: jsonb("payload").notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
});

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  contractId: uuid("contract_id").references(() => contracts.id, { onDelete: "cascade" }),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  detail: jsonb("detail").notNull(),
  ts: timestamp("ts", { withTimezone: true }).notNull().defaultNow(),
});
