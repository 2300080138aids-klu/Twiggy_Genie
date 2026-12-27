import { loadDataset } from '../src/db/dataset';
import { getStore } from '../src/db';

async function main() {
  const { restaurants, dishes } = loadDataset();
  const store = getStore();
  await store.replaceCatalog(restaurants, dishes);
  console.log(`Seeded ${restaurants.length} restaurants and ${dishes.length} dishes into ${process.env.DATABASE_URL ? 'Neon Postgres' : 'in-memory store'}.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
