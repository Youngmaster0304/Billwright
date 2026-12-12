import { NextResponse } from "next/server";
import { ZodError, type ZodSchema } from "zod";

export class ApiError extends Error {
  readonly status: number;
  readonly detail?: string;
  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export function jsonOk(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

/** Never leak stack traces or Stripe internals to the client. */
export function jsonError(status: number, error: string, detail?: string) {
  return NextResponse.json({ error, detail }, { status });
}

export function toErrorResponse(err: unknown) {
  if (err instanceof ApiError) return jsonError(err.status, err.message, err.detail);
  if (err instanceof ZodError) {
    return jsonError(400, "Invalid request", err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  if (err instanceof Error) {
    const status = /not found/i.test(err.message) ? 404 : /blocked|already|draft|cannot/i.test(err.message) ? 409 : 500;
    return jsonError(status, err.message.slice(0, 500));
  }
  return jsonError(500, "Unexpected error");
}

export async function parseJson<T>(req: Request, schema: ZodSchema<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(400, "Request body must be valid JSON");
  }
  return schema.parse(raw);
}

export async function withRoute(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    return toErrorResponse(err);
  }
}
