import type { Speaker, Utterance } from "../types";
import type { Mode } from "./store";

export type SavedSession = {
  id: string;
  name: string;
  savedAt: number;
  mode: Mode;
  speakers: Speaker[];
  utterances: Utterance[];
};

const DB_NAME = "voicebridge-sessions";
const STORE_NAME = "sessions";
const DB_VERSION = 1;
export const SESSIONS_STORAGE_KEY = "alt.sessions.v1";
export const MAX_SAVED_SESSIONS = 50;

function generateSessionId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
  } catch {}
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function sortNewestFirst(sessions: SavedSession[]): SavedSession[] {
  return [...sessions].sort((a, b) => b.savedAt - a.savedAt);
}

function isSavedSession(value: unknown): value is SavedSession {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<SavedSession>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.name === "string" &&
    typeof candidate.savedAt === "number" &&
    typeof candidate.mode === "string" &&
    Array.isArray(candidate.speakers) &&
    Array.isArray(candidate.utterances)
  );
}

function readFallbackSessions(): SavedSession[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? sortNewestFirst(parsed.filter(isSavedSession)) : [];
  } catch {
    return [];
  }
}

function writeFallbackSessions(sessions: SavedSession[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
  } catch {}
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open sessions database"));
  });
}

function runIdb<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        const req = action(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
        tx.oncomplete = () => db.close();
        tx.onabort = () => db.close();
        tx.onerror = () => db.close();
      })
  );
}

async function listFromIdb(): Promise<SavedSession[]> {
  const result = await runIdb("readonly", (store) => store.getAll());
  return Array.isArray(result) ? sortNewestFirst(result.filter(isSavedSession)) : [];
}

async function saveToIdb(session: SavedSession): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(session);
    const getAllReq = store.getAll();
    getAllReq.onsuccess = () => {
      const all = Array.isArray(getAllReq.result)
        ? sortNewestFirst(getAllReq.result.filter(isSavedSession))
        : [];
      for (const stale of all.slice(MAX_SAVED_SESSIONS)) {
        store.delete(stale.id);
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Failed to save session"));
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error ?? new Error("Save session transaction aborted"));
    };
  });
}

async function deleteFromIdb(id: string): Promise<void> {
  await runIdb("readwrite", (store) => store.delete(id));
}

export async function saveSession(
  name: string,
  snapshot: Omit<SavedSession, "id" | "name" | "savedAt">
): Promise<SavedSession> {
  const savedAt = Date.now();
  const trimmedName = name.trim();
  const session: SavedSession = {
    id: generateSessionId(),
    name: trimmedName || `${new Date(savedAt).toLocaleString()} (${snapshot.mode})`,
    savedAt,
    mode: snapshot.mode,
    speakers: snapshot.speakers.map((s) => ({ ...s })),
    utterances: snapshot.utterances.map((u) => ({ ...u })),
  };

  if (typeof indexedDB !== "undefined") {
    try {
      await saveToIdb(session);
      return session;
    } catch {}
  }

  const next = sortNewestFirst([session, ...readFallbackSessions()]).slice(0, MAX_SAVED_SESSIONS);
  writeFallbackSessions(next);
  return session;
}

export async function listSessions(): Promise<SavedSession[]> {
  if (typeof indexedDB !== "undefined") {
    try {
      return await listFromIdb();
    } catch {}
  }
  return readFallbackSessions();
}

export async function deleteSession(id: string): Promise<void> {
  if (typeof indexedDB !== "undefined") {
    try {
      await deleteFromIdb(id);
      return;
    } catch {}
  }
  const next = readFallbackSessions().filter((s) => s.id !== id);
  writeFallbackSessions(next);
}
