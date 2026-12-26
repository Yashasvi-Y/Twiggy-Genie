export interface DatabaseReconnectOptions {
  initialDelayMs?: number;
  maxDelayMs?: number;
}

export function startDatabaseReconnect(
  connect: () => Promise<void>,
  onFailure: (error: unknown) => void,
  options: DatabaseReconnectOptions = {}
): () => void {
  const initialDelayMs = options.initialDelayMs ?? 1_000;
  const maxDelayMs = options.maxDelayMs ?? 30_000;
  let delayMs = initialDelayMs;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = () => {
    if (stopped) {
      return;
    }
    timer = setTimeout(async () => {
      timer = undefined;
      if (stopped) {
        return;
      }
      try {
        await connect();
      } catch (error) {
        if (stopped) {
          return;
        }
        onFailure(error);
        delayMs = Math.min(delayMs * 2, maxDelayMs);
        schedule();
      }
    }, delayMs);
    timer.unref();
  };

  schedule();
  return () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}
