/** HTTP clients for the model APIs.
 *
 * One place for auth, timeouts, retries with backoff on 429/5xx and
 * transport errors, latency recording and usage extraction. Credentials are
 * passed in at runtime and are never printed, logged, echoed or written to
 * files.
 *
 * Two concrete clients:
 * - WorkersAIClient: Cloudflare Workers AI REST API (per-model URL, responses
 *   wrapped in a {"result", "success", "errors"} envelope).
 * - FireworksClient: Fireworks OpenAI-compatible chat completions (fixed URL,
 *   model in the payload, plain response body).
 *
 * Both share a CallBudget so --max-calls caps the total across providers.
 * The HTTP call itself goes through an injectable transport (default: the
 * global fetch) so tests can mock responses without any network.
 */

export const WORKERS_URL = "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}";
export const FIREWORKS_URL = "https://api.fireworks.ai/inference/v1/chat/completions";
const RETRYABLE_STATUS = new Set<number>([429, ...Array.from({ length: 100 }, (_, i) => 500 + i)]);
const ERROR_BODY_LIMIT = 500; // characters kept in ApiError messages

export class BudgetExceeded extends Error {
  constructor(limit: number) {
    super(`API call budget of ${limit} reached`);
  }
}

export class ApiError extends Error {
  readonly status_code: number;
  readonly body: string;
  constructor(status_code: number, body: string) {
    super(`HTTP ${status_code}: ${body.slice(0, ERROR_BODY_LIMIT)}`);
    this.status_code = status_code;
    this.body = body.slice(0, ERROR_BODY_LIMIT);
  }
}

export interface CallResult {
  raw: Record<string, unknown>; // model output, envelope already unwrapped
  latency_ms: number; // wall clock of the successful attempt only
  total_latency_ms: number; // wall clock of the whole call, including retries/backoff
  usage: Record<string, unknown>; // usage/billing fields exactly as returned (may be empty)
  attempts: number; // HTTP requests made, including retries
}

/** Counts HTTP attempts across every client that shares it. */
export class CallBudget {
  readonly limit: number | null;
  spent = 0;

  constructor(limit: number | null = null) {
    this.limit = limit;
  }

  get calls_made(): number {
    return this.spent;
  }

  count(): void {
    if (this.limit !== null && this.spent >= this.limit) {
      throw new BudgetExceeded(this.limit);
    }
    this.spent += 1;
  }
}

export type TransportInit = {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal;
};
export type Transport = (url: string, init: TransportInit) => Promise<Response>;

export interface BaseClientOptions {
  timeout_s?: number;
  max_retries?: number;
  budget?: CallBudget;
  transport?: Transport;
  sleep?: (seconds: number) => Promise<void>;
}

interface Endpoint {
  authHeaders(): Record<string, string>;
  endpoint(modelId: string): string;
  unwrap(raw: unknown, statusCode: number): Record<string, unknown>;
}

/** Shared retry/latency/budget plumbing for HTTP model APIs. */
class BaseClient {
  protected readonly max_retries: number;
  protected readonly budget: CallBudget;
  private readonly transport: Transport;
  private readonly sleepFn: (seconds: number) => Promise<void>;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;

  constructor(endpoint: Endpoint, options: BaseClientOptions = {}) {
    this.max_retries = options.max_retries ?? 3;
    this.budget = options.budget ?? new CallBudget();
    this.transport = options.transport ?? ((url, init) => fetch(url, init));
    this.sleepFn = options.sleep ?? ((seconds) => sleepSeconds(seconds));
    this.headers = endpoint.authHeaders();
    this.timeoutMs = (options.timeout_s ?? 120) * 1000;
    this.endpoint = endpoint;
  }
  private readonly endpoint: Endpoint;

  get calls_made(): number {
    return this.budget.calls_made;
  }

  /** Run one model call. Retries 429/5xx and transport errors with
   * backoff; every attempt counts against the budget. */
  async run(modelId: string, payload: unknown): Promise<CallResult> {
    const url = this.endpoint.endpoint(modelId);
    const start = performance.now();
    let attempts = 0;
    for (let attempt = 0; attempt <= this.max_retries; attempt++) {
      this.budget.count();
      attempts += 1;
      const attemptStart = performance.now();
      let response: Response;
      try {
        response = await this.transport(url, {
          method: "POST",
          headers: this.headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (exc) {
        if (attempt < this.max_retries) {
          await this.backoff(attempt);
          continue;
        }
        throw new ApiError(0, `transport error: ${(exc as Error).name}`);
      }
      if (RETRYABLE_STATUS.has(response.status) && attempt < this.max_retries) {
        await this.backoff(attempt);
        continue;
      }
      if (response.status >= 400) {
        throw new ApiError(response.status, await response.text());
      }
      const raw = this.endpoint.unwrap(await response.json(), response.status);
      const latencyMs = performance.now() - attemptStart;
      const totalMs = performance.now() - start;
      const usage =
        (raw && typeof raw === "object" && !Array.isArray(raw) && raw.usage) || {};
      return {
        raw,
        latency_ms: latencyMs,
        total_latency_ms: totalMs,
        usage: usage as Record<string, unknown>,
        attempts,
      };
    }
    throw new ApiError(0, "exhausted retries"); // unreachable
  }

  private async backoff(attempt: number): Promise<void> {
    const seconds = Math.min(8, 0.5 * 2 ** attempt) + Math.random() * 0.25;
    await this.sleepFn(seconds);
  }
}

function sleepSeconds(seconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}

/** Client for POST /accounts/{id}/ai/run/{model} on Cloudflare. */
export class WorkersAIClient extends BaseClient {
  constructor(
    account_id: string,
    api_token: string,
    options: BaseClientOptions & { max_calls?: number | null } = {},
  ) {
    const { max_calls, ...rest } = options;
    const budget = rest.budget ?? (max_calls !== undefined ? new CallBudget(max_calls) : undefined);
    super(
      {
        authHeaders: () => ({
          Authorization: `Bearer ${api_token}`,
          "Content-Type": "application/json",
        }),
        endpoint: (modelId) =>
          WORKERS_URL.replace("{account_id}", account_id).replace("{model}", modelId),
        unwrap: (raw, statusCode) => unwrapWorkersEnvelope(raw, statusCode),
      },
      { ...rest, budget },
    );
  }
}

function unwrapWorkersEnvelope(raw: unknown, statusCode: number): Record<string, unknown> {
  // Strip the Cloudflare REST envelope {"result": ..., "success": ...}.
  if (
    raw !== null &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    "result" in raw &&
    "success" in raw
  ) {
    const env = raw as Record<string, unknown>;
    if (!env.success) {
      throw new ApiError(statusCode, JSON.stringify(env.errors ?? []));
    }
    const result = env.result;
    return result !== null && typeof result === "object" && !Array.isArray(result)
      ? (result as Record<string, unknown>)
      : { value: result };
  }
  return raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : { value: raw };
}

/** Client for Fireworks' OpenAI-compatible chat completions endpoint. */
export class FireworksClient extends BaseClient {
  constructor(
    api_key: string,
    options: BaseClientOptions & { max_calls?: number | null } = {},
  ) {
    const { max_calls, ...rest } = options;
    const budget = rest.budget ?? (max_calls !== undefined ? new CallBudget(max_calls) : undefined);
    super(
      {
        authHeaders: () => ({
          Authorization: `Bearer ${api_key}`,
          "Content-Type": "application/json",
        }),
        endpoint: () => FIREWORKS_URL,
        unwrap: (raw) =>
          raw !== null && typeof raw === "object" && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : { value: raw },
      },
      { ...rest, budget },
    );
  }
}
