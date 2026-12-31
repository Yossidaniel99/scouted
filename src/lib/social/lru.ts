/** Tiny in-memory LRU for rendered social PNGs. Cap stays small for the 512 MB plan. */
export class ByteLru {
  private readonly map = new Map<string, Uint8Array>();

  constructor(private readonly cap: number) {}

  get(key: string): Uint8Array | undefined {
    const value = this.map.get(key);
    if (!value) return undefined;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: string, value: Uint8Array): void {
    if (value.byteLength > 1_500_000) return;
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.cap) {
      const oldest = this.map.keys().next().value;
      if (oldest == null) break;
      this.map.delete(oldest);
    }
  }

  get size(): number {
    return this.map.size;
  }
}

export const SOCIAL_CARD_LRU_CAP = 8;

const globalCache = globalThis as unknown as { socialCardLru?: ByteLru };

export function socialCardCache(): ByteLru {
  globalCache.socialCardLru ??= new ByteLru(SOCIAL_CARD_LRU_CAP);
  return globalCache.socialCardLru;
}
