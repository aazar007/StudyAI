import fs from 'fs/promises';
import path from 'path';
import { createClient, type Client } from '@libsql/client';

const STORAGE_PREFIX = process.env.STUDYAI_STORAGE_PREFIX ?? 'study-ai';
const LOCAL_DATA_DIR = path.join(process.cwd(), 'data');

let tursoClient: Client | null = null;
let tursoReady: Promise<void> | null = null;

function tursoConfig() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  return url && authToken ? { url, authToken } : null;
}

function kvConfig() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

function storageKey(key: string) {
  return `${STORAGE_PREFIX}:${key}`;
}

function localPath(key: string) {
  return path.join(LOCAL_DATA_DIR, `${key}.json`);
}

function assertPersistentStorageConfigured() {
  if (process.env.VERCEL && !tursoConfig() && !kvConfig()) {
    throw new Error(
      'Persistent storage is not configured. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Vercel.'
    );
  }
}

async function getTursoClient() {
  const config = tursoConfig();
  if (!config) return null;

  tursoClient ??= createClient(config);
  tursoReady ??= tursoClient.execute(`
    CREATE TABLE IF NOT EXISTS studyai_store (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `).then(() => undefined);

  await tursoReady;
  return tursoClient;
}

async function kvCommand(command: string[]) {
  const config = kvConfig();
  if (!config) return undefined;

  const res = await fetch(config.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });

  if (!res.ok) {
    throw new Error(`Storage request failed: ${res.status} ${await res.text()}`);
  }

  return (await res.json()) as { result?: unknown };
}

export async function getJson<T>(key: string, fallback: T): Promise<T> {
  const turso = await getTursoClient();
  if (turso) {
    const result = await turso.execute({
      sql: 'SELECT value FROM studyai_store WHERE key = ?',
      args: [storageKey(key)],
    });
    const value = result.rows[0]?.value;
    return typeof value === 'string' ? JSON.parse(value) as T : fallback;
  }

  const kv = await kvCommand(['GET', storageKey(key)]);
  if (kv) {
    return typeof kv.result === 'string' ? JSON.parse(kv.result) as T : fallback;
  }

  assertPersistentStorageConfigured();

  try {
    return JSON.parse(await fs.readFile(localPath(key), 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

export async function setJson<T>(key: string, value: T) {
  const serialized = JSON.stringify(value);
  const turso = await getTursoClient();
  if (turso) {
    await turso.execute({
      sql: `
        INSERT INTO studyai_store (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = excluded.updated_at
      `,
      args: [storageKey(key), serialized, new Date().toISOString()],
    });
    return;
  }

  const kv = await kvCommand(['SET', storageKey(key), serialized]);
  if (kv) return;

  assertPersistentStorageConfigured();

  const filePath = localPath(key);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(value, null, 2));
}

export async function deleteJson(key: string) {
  const turso = await getTursoClient();
  if (turso) {
    await turso.execute({
      sql: 'DELETE FROM studyai_store WHERE key = ?',
      args: [storageKey(key)],
    });
    return;
  }

  const kv = await kvCommand(['DEL', storageKey(key)]);
  if (kv) return;

  assertPersistentStorageConfigured();

  try {
    await fs.unlink(localPath(key));
  } catch {
    // Missing local files are already deleted.
  }
}
