import type { SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { reviewLogs } from "../db/schema";

const pending = new WeakMap<Db, Promise<unknown>>();

// Сериализуем оценку, отмену и изменения активной подборки в одном процессе.
export async function withReviewLock<T>(db: Db, action: () => Promise<T>): Promise<T> {
  const task = (pending.get(db) ?? Promise.resolve()).then(action);
  const settled = task.catch(() => {});
  pending.set(db, settled);
  try {
    return await task;
  } finally {
    if (pending.get(db) === settled) pending.delete(db);
  }
}

export function removeReviewHistory(db: Db, filter: SQL) {
  return withReviewLock(db, async () => {
    await db.delete(reviewLogs).where(filter);
  });
}
