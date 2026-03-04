import 'dotenv/config';
import { createApp } from './server';
import { seedDatabase } from './db/seed';

const PORT = Number(process.env.PORT ?? 3000);

async function main() {
  await seedDatabase();

  const app = createApp();
  app.listen(PORT, () => {
    console.log(`[server] Jolly Reward Engine running on http://localhost:${PORT}`);
  });
}

main().catch(err => {
  console.error('[startup]', err);
  process.exit(1);
});
