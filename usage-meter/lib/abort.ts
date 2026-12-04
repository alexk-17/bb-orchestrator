export async function abortable<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
  // A host request may stay pending after its caller is disposed.
  let abort!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    return await Promise.race([request, stopped]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
