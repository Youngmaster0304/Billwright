import type { Database } from "./client";

/**
 * Seed skeleton. Phase 9 fills in the full demo seed (clean contract, recorded
 * extraction, open dispute on invoice 4). Keeping the signature stable here lets
 * the rest of the app assume a single entrypoint.
 */
export async function seed(_db: Database): Promise<void> {
  throw new Error("Seed not implemented yet (Phase 9).");
}
