import { createDatabase, DrizzleStore } from './drizzle-store';
import { loadDataset } from './dataset';
import { MemoryStore } from './memory-store';
import type { Store } from '@/domain/store';

let singleton: Store | undefined;

/** Production fails fast at startup; only local dev/tests may use MemoryStore. */
export function assertProductionDatabaseUrl(): void {
  if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
    throw new Error(
      'DATABASE_URL is required in production. The in-memory Store is only for local development and tests.',
    );
  }
}

/**
 * Production uses Neon Postgres via Drizzle. When DATABASE_URL is absent
 * (local tests/demos), an in-memory Store with identical semantics is seeded
 * from data/.
 */
export function getStore(): Store {
  assertProductionDatabaseUrl();
  if (!singleton) {
    const url = process.env.DATABASE_URL;
    if (url) {
      singleton = new DrizzleStore(createDatabase(url));
    } else {
      const memory = new MemoryStore();
      const { restaurants, dishes } = loadDataset();
      void memory.replaceCatalog(restaurants, dishes);
      singleton = memory;
    }
  }
  return singleton;
}

/** Override the store for tests; pass undefined to restore the default. */
export function setStore(store: Store | undefined): void {
  singleton = store;
}
