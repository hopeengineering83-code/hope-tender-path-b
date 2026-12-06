// Operator-requested diagnostics only; normal AI runtime budgets are unchanged.
export const DIAGNOSTIC_TOTAL_BUDGET_MS = 24_000;
export const DIAGNOSTIC_MAX_CONCURRENCY = 4;

export function diagnosticProviderBudgetMs(count: number): number {
  return Math.floor(DIAGNOSTIC_TOTAL_BUDGET_MS /
    Math.max(1, Math.ceil(count / DIAGNOSTIC_MAX_CONCURRENCY)));
}

// Each group is bounded; Promise.all preserves canonical display order.
// Only explicitly requested diagnostics run concurrently, never runtime failover.
export async function runProviderDiagnosticBatch<T, R>(
  providers: readonly T[],
  test: (provider: T, budgetMs: number) => Promise<R>,
): Promise<R[]> {
  const budget = diagnosticProviderBudgetMs(providers.length);
  const results: R[] = [];
  for (let i = 0; i < providers.length; i += DIAGNOSTIC_MAX_CONCURRENCY) {
    results.push(...await Promise.all(
      providers.slice(i, i + DIAGNOSTIC_MAX_CONCURRENCY).map(p => test(p, budget)),
    ));
  }
  return results;
}

export async function withDiagnosticTimeout<T>(
  ms: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Request timed out after ${ms}ms`);
      reject(error);
      controller.abort(error);
    }, ms);
  });
  try {
    return await Promise.race([timeout, run(controller.signal)]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
