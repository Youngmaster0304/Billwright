import fs from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { llmTargets, useRecordedExtraction, type LlmTarget } from "@/lib/env";
import {
  TERMS_JSON_SCHEMA,
  TermsSchema,
  TermsValidationError,
  assertValidTerms,
  type ClauseLike,
  type Terms,
  type ValidationIssue,
} from "./schema";

export type ExtractResult = {
  terms: Terms;
  model: string;
  attempts: number;
};

const TOOL_NAME = "record_billing_terms";

const SYSTEM_PROMPT = `You extract billing terms from signed B2B SaaS contracts.

Rules:
- Extract only what the contract states. Never infer, compute, or invent.
- Every source needs the exact clause label, its page, and a verbatim quote from that clause.
- Quotes must copy the contract word for word (punctuation may differ only in typographic quotes/dashes).
- If a term is absent, return null where the schema allows it.
- Amounts: monthly_cents and amount_cents are integer cents (e.g. $2,000 -> 200000).
- Tier unit prices use unit_price_cents_decimal: cents per unit as a decimal string (e.g. $0.004 per call -> "0.4").
- Tiers are graduated: each tier's up_to is the cumulative upper bound; the last tier has up_to null.
- Platform fee phases must be contiguous and start at month 1; to_month null means open-ended.
- "api_calls" style snake_case keys for meters; use the contract's own noun (e.g. api_calls, seats, gb_stored).
- Dates are ISO YYYY-MM-DD.
- Call the tool exactly once with the complete terms.`;

function clausesPrompt(clauses: ClauseLike[]): string {
  return [
    "Contract clauses follow. Each clause is labelled and numbered by page.",
    "",
    ...clauses.map(
      (c) => `--- CLAUSE: ${c.label} (page ${c.page}) ---\n${c.text.trim()}\n`,
    ),
    "Extract the billing terms for this contract.",
  ].join("\n");
}

type RawAttempt = { args: unknown; text: string };

async function callAnthropic(target: LlmTarget, clauses: ClauseLike[], repair?: string): Promise<RawAttempt> {
  const client = new Anthropic({ apiKey: target.apiKey });
  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: clausesPrompt(clauses) },
  ];
  if (repair) {
    messages.push({ role: "assistant", content: repair });
    messages.push({
      role: "user",
      content:
        "Your previous output failed validation. Fix exactly these issues and call the tool again:\n" +
        repair,
    });
  }
  const response = await client.messages.create({
    model: target.model,
    max_tokens: 8192,
    temperature: 0,
    system: SYSTEM_PROMPT,
    messages,
    tools: [
      {
        name: TOOL_NAME,
        description: "Record the billing terms extracted from the contract.",
        input_schema: TERMS_JSON_SCHEMA as unknown as Anthropic.Tool.InputSchema,
      },
    ],
    tool_choice: { type: "tool", name: TOOL_NAME },
  });
  const block = response.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") throw new Error("model did not return a tool call");
  return { args: block.input, text: JSON.stringify(block.input) };
}

type OpenAiToolCall = {
  function?: { name?: string; arguments?: string };
};

async function callOpenAiCompatible(target: LlmTarget, clauses: ClauseLike[], repair?: string): Promise<RawAttempt> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);
  try {
    const messages: Array<{ role: string; content: string }> = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: clausesPrompt(clauses) },
    ];
    if (repair) {
      messages.push({
        role: "user",
        content: `Your previous output failed validation. Fix exactly these issues and call the tool again:\n${repair}`,
      });
    }
    const res = await fetch(`${target.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${target.apiKey}`,
      },
      body: JSON.stringify({
        model: target.model,
        temperature: 0,
        max_tokens: 8000,
        messages,
        tools: [
          {
            type: "function",
            function: {
              name: TOOL_NAME,
              description: "Record the billing terms extracted from the contract.",
              parameters: TERMS_JSON_SCHEMA,
            },
          },
        ],
        tool_choice: { type: "function", function: { name: TOOL_NAME } },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`${target.name} HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string; tool_calls?: OpenAiToolCall[] } }>;
    };
    const message = json.choices?.[0]?.message;
    const toolCall = message?.tool_calls?.find((c) => c.function?.name === TOOL_NAME) ?? message?.tool_calls?.[0];
    if (toolCall?.function?.arguments) {
      return { args: JSON.parse(toolCall.function.arguments), text: toolCall.function.arguments };
    }
    if (message?.content) {
      // Some models ignore tool_choice and return the JSON inline. Accept it only
      // if it parses; the schema validation below still applies.
      const match = message.content.match(/\{[\s\S]*\}/);
      if (match) return { args: JSON.parse(match[0]), text: match[0] };
    }
    throw new Error(`${target.name} returned no tool call`);
  } finally {
    clearTimeout(timeout);
  }
}

async function attempt(target: LlmTarget, clauses: ClauseLike[], repair?: string): Promise<RawAttempt> {
  return target.provider === "anthropic"
    ? callAnthropic(target, clauses, repair)
    : callOpenAiCompatible(target, clauses, repair);
}

function issuesToPrompt(issues: ValidationIssue[]): string {
  return issues.map((i) => `- ${i.path}: ${i.message}`).join("\n");
}

export async function extractTerms(clauses: ClauseLike[]): Promise<ExtractResult> {
  if (clauses.length === 0) throw new Error("No clauses to extract from");

  // eslint-disable-next-line react-hooks/rules-of-hooks
  if (useRecordedExtraction()) {
    const raw = await fs.readFile(
      path.join(process.cwd(), "fixtures", "extraction-clean.json"),
      "utf8",
    );
    const terms = TermsSchema.parse(JSON.parse(raw));
    assertValidTerms(terms, clauses);
    return { terms, model: "recorded:extraction-clean.json", attempts: 0 };
  }

  const targets = llmTargets();
  if (targets.length === 0) {
    throw new Error(
      "No LLM credentials configured. Set ANTHROPIC_API_KEY or an OpenRouter/NVIDIA/Gemini/Groq key, or set USE_RECORDED_EXTRACTION=true.",
    );
  }

  let lastError: Error | null = null;
  let attempts = 0;

  for (const target of targets) {
    let repair: string | undefined;
    for (let pass = 0; pass < 2; pass++) {
      attempts++;
      try {
        const raw = await attempt(target, clauses, repair);
        const terms = TermsSchema.parse(raw.args);
        assertValidTerms(terms, clauses);
        return { terms, model: `${target.name}:${target.model}`, attempts };
      } catch (err) {
        if (err instanceof TermsValidationError) {
          repair = issuesToPrompt(err.issues);
          lastError = err;
          continue;
        }
        if (err instanceof Error) {
          lastError = err;
          break; // transport/schema failure: try the next provider
        }
        lastError = new Error(String(err));
        break;
      }
    }
  }

  throw new Error(
    `Extraction failed after ${attempts} attempt(s). ${lastError?.message ?? "Unknown error"}`,
  );
}
