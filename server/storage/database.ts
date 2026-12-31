import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { AgentTask, Memory } from '../../shared/contracts.js';

export class Store {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, payload TEXT NOT NULL, created INTEGER, voice TEXT, delegation TEXT, UNIQUE(voice,delegation));
      CREATE TABLE IF NOT EXISTS memories (id TEXT PRIMARY KEY, text TEXT, createdAt INTEGER);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, payload TEXT NOT NULL);`);
  }
  set(key: string, value: unknown) {
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key, JSON.stringify(value));
  }
  get<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT payload FROM settings WHERE key=?').get(key);
    return row ? JSON.parse(String(row.payload)) : fallback;
  }
  save(task: AgentTask) {
    // No prompt buffers, approval payloads, streaming text or raw tool transcripts on disk.
    const { partial: _partial, ...record } = task;
    this.db
      .prepare(`INSERT INTO tasks VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`)
      .run(
        task.id,
        JSON.stringify(record),
        task.createdAt,
        task.voiceSessionId ?? null,
        task.delegationId ?? null,
      );
  }
  tasks(): AgentTask[] {
    return this.db
      .prepare('SELECT payload FROM tasks ORDER BY created DESC')
      .all()
      .map((row) => JSON.parse(String(row.payload)));
  }
  memories(): Memory[] {
    return this.db.prepare('SELECT * FROM memories ORDER BY createdAt DESC').all() as unknown as Memory[];
  }
  remember(text: string) {
    this.db.prepare('INSERT INTO memories VALUES (?,?,?)').run(randomUUID(), text, Date.now());
  }
  forget(id: string) {
    this.db.prepare('DELETE FROM memories WHERE id=?').run(id);
  }
  close() {
    this.db.close();
  }
}
