import dotenv from 'dotenv';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { whatsappInstances } from '../core/database/schema/whatsapp.js';
import { eq } from 'drizzle-orm';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in env.');
  process.exit(1);
}

const client = postgres(dbUrl, { max: 1 });
const db = drizzle(client);

const mappings = [
  { name: 'Manvender', ownerId: '1d1c002f-9679-4929-8e8f-34dad410f52f' },
  { name: 'Sourabh', ownerId: '9af5fb50-d44d-48d8-81da-cbcae2c43703' },
  { name: 'Chotu Ji 1', ownerId: '0a09a221-c04f-4acd-a22f-071153d31c67' },
  { name: 'Priyanka', ownerId: '6c202d0c-486f-481c-add5-77d45e3a45bf' },
];

async function run() {
  console.log(
    'Backfilling instance owners on database:',
    dbUrl ? dbUrl.split('@')[1] : '',
  );
  for (const map of mappings) {
    const [instance] = await db
      .update(whatsappInstances)
      .set({ ownedByUserId: map.ownerId, updatedAt: new Date() })
      .where(eq(whatsappInstances.name, map.name))
      .returning();

    if (instance) {
      console.log(`✅ Set owner of ${map.name} to ${map.ownerId}`);
    } else {
      console.log(`⚠️ Instance named "${map.name}" not found.`);
    }
  }
  await client.end();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
