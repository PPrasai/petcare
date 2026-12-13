import type { Db } from '../db/connection';
import { userPreferences } from '../db/schema';
import { eq, sql } from 'drizzle-orm';

/**
 * CON-petcare-003 I-31: the one-off move from the old default. Every `system` row becomes `time`;
 * `light`, `dark` and the rest are left alone. It is not a migration (I-20) and a second run changes 0 rows.
 * Returns the number of rows changed.
 */
export async function moveThemeToTime(db: Db): Promise<number> {
  const moved = await db
    .update(userPreferences)
    .set({ theme: 'time', updatedAt: sql`now()` })
    .where(eq(userPreferences.theme, 'system'))
    .returning({ userId: userPreferences.userId });
  return moved.length;
}
