import type { Score } from './entry';
/** No scene text or names. Global bound also limits chats/users retained by operator installs. */
export class LastScores {
  private rows = new Map<string, Score & { userId: string; chatId: string }>();
  constructor(private readonly limit = 500) {}
  record(userId: string, chatId: string, scores: Record<string, number | null>, at = Date.now()): void {
    for (const [entryId, score] of Object.entries(scores)) {
      const key = JSON.stringify([userId, chatId, entryId]);
      this.rows.delete(key);
      this.rows.set(key, { userId, chatId, entryId, score, at });
      if (this.rows.size > this.limit) this.rows.delete(this.rows.keys().next().value!);
    }
  }
  get(userId: string, chatId: string, entryIds: string[]): Score[] {
    return entryIds.slice(0, 50).flatMap((entryId) => {
      const row = this.rows.get(JSON.stringify([userId, chatId, entryId]));
      return row ? [{ entryId, score: row.score, at: row.at }] : [];
    });
  }
  get size(): number { return this.rows.size; }
}
