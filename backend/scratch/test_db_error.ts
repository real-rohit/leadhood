import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.js';
import { DatabaseService } from '../src/core/database/database.service.js';
import { sql } from 'drizzle-orm';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const db = app.get(DatabaseService);
  try {
    const leadId = '1d595bec-36a3-4d05-a93d-152730dec24f';
    const cutoff = new Date('2026-06-15T01:43:38Z');
    
    await db.db.execute(sql`
      select count(*)::int from "lead_followups" where ("lead_followups"."lead_id" = ${leadId} and "lead_followups"."status" IN ('sent', 'responded') OR ("lead_followups"."status" = 'completed' AND "lead_followups"."completed_at" IS NOT NULL) and "lead_followups"."completed_at" > ${cutoff.toISOString()}::timestamptz)
    `);
    console.log('Success!');
  } catch (err: any) {
    console.error('ERROR MESSAGE:', err.message);
    console.error('ERROR CAUSE:', err.cause);
    console.error('FULL ERROR:', err);
  }
  await app.close();
}
main();
