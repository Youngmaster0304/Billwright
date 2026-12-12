"use client";

import { EventFeed } from "@/components/EventFeed";

export default function EventsPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Webhook events</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Live effects from Stripe webhooks (invoice lifecycle, credit notes, test clocks). Run{" "}
          <code className="font-mono text-xs">npm run stripe:listen</code> locally, then pay an invoice with test card
          4242 4242 4242 4242 to watch events arrive. Webhooks are recorded once per Stripe event id, so retries are
          safe.
        </p>
      </div>
      <EventFeed />
    </div>
  );
}
