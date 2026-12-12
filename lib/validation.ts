import { z } from "zod";

export const ActivateSchema = z.object({}).strict();

export const SimulateSchema = z.object({
  injectError: z.enum(["tier_boundary", "ramp_month", "credit_scope"]).nullish(),
});

export const UsageSchema = z.object({
  contractId: z.string().uuid(),
  meterKey: z.string().min(1).optional(),
  value: z.number().int().positive().max(100_000_000),
  ts: z.string().datetime().optional(),
});

export const DisputeSchema = z.object({
  token: z.string().min(8),
  invoiceLineId: z.string().uuid(),
  reason: z.string().min(5).max(2000),
});

export const ResolveSchema = z.object({
  action: z.enum(["accept", "reject"]),
  resolution: z.string().min(3).max(2000),
});

export const TermsPatchSchema = z.object({
  terms: z.unknown(),
});
