// Password hashing takes memory and time on a shared host: only a few run at once, a few more wait, the rest are
// refused at once, without hashing.

export const MAX_ACTIVE_HASHES = 2;
const MAX_WAITING_HASHES = 8;

export class HashQueueFull extends Error {
  constructor() {
    super("Too many password checks are waiting.");
    this.name = "HashQueueFull";
  }
}

export function createLimiter(maxActive: number, maxWaiting: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  async function run<Result>(job: () => Promise<Result>): Promise<Result> {
    if (active < maxActive) active += 1;
    else if (waiting.length < maxWaiting) await new Promise<void>((start) => waiting.push(start));
    else throw new HashQueueFull();
    try {
      return await job();
    } finally {
      // The place is handed straight to the next one waiting, so a newcomer cannot slip in between.
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  }
  return Object.assign(run, { isFull: () => active >= maxActive && waiting.length >= maxWaiting });
}

export const runHash = createLimiter(MAX_ACTIVE_HASHES, MAX_WAITING_HASHES);
