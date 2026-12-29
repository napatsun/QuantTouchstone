/**
 * Why there is no data. `answer`: the API said so, with its own code. `no_answer`: it could not be
 * reached. `unsure`: the same for a request that changes something, which may have arrived.
 */
export class Problem extends Error {
  constructor(
    readonly reason: "answer" | "no_answer" | "unsure",
    readonly status: number | null = null,
    readonly code: string | null = null,
    readonly requestId: string | null = null,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code ?? reason);
  }

  /** Whether the same request can work a moment later. */
  get canRetry(): boolean {
    return this.status === null || this.status === 429 || this.status >= 500;
  }
}

type Body = { code?: unknown; request_id?: unknown; details?: unknown };

/** The error in the form of spec 05, section 2. Null: somebody else than our API wrote it. */
export function ourError(body: unknown): Body | null {
  const error = (body as { error?: Body } | null | undefined)?.error;
  return typeof error?.code === "string" ? error : null;
}

export function problemOf(response: Response, body: unknown): Problem {
  const error = ourError(body);
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  return new Problem(
    "answer",
    response.status,
    text(error?.code),
    text(error?.request_id) ?? response.headers.get("X-Request-ID"),
    (error?.details ?? {}) as Record<string, unknown>,
  );
}
