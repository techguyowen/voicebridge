import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Speaker, Utterance } from "../types";
import {
  MAX_SAVED_SESSIONS,
  SESSIONS_STORAGE_KEY,
  deleteSession,
  listSessions,
  saveSession,
} from "./sessionArchive";

const SPEAKERS: Speaker[] = [{ id: "s1", name: "Teacher", color: "#4fc3f7", position: "across" }];
const UTTERANCES: Utterance[] = [
  { id: "u1", text: "Open to page 12.", startMs: 0, endMs: 1000, speakerId: "s1", final: true },
];

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size;
    },
  };
}

describe("sessionArchive", () => {
  const prevLocalStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
  const prevIndexedDb = (globalThis as unknown as { indexedDB?: IDBFactory }).indexedDB;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    (globalThis as unknown as { localStorage: Storage }).localStorage = createMemoryStorage();
    delete (globalThis as unknown as { indexedDB?: IDBFactory }).indexedDB;
  });

  afterEach(() => {
    vi.useRealTimers();
    if (prevLocalStorage !== undefined) {
      (globalThis as unknown as { localStorage: Storage }).localStorage = prevLocalStorage;
    } else {
      delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
    }
    if (prevIndexedDb !== undefined) {
      (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = prevIndexedDb;
    } else {
      delete (globalThis as unknown as { indexedDB?: IDBFactory }).indexedDB;
    }
  });

  it("saves, lists newest-first, and deletes sessions using localStorage fallback", async () => {
    const first = await saveSession("Period 1", {
      mode: "classroom",
      speakers: SPEAKERS,
      utterances: UTTERANCES,
    });
    vi.advanceTimersByTime(5000);
    const second = await saveSession("Dinner", {
      mode: "table",
      speakers: SPEAKERS,
      utterances: UTTERANCES,
    });

    const list = await listSessions();
    expect(list.map((s) => s.id)).toEqual([second.id, first.id]);
    expect(list[0]?.name).toBe("Dinner");
    expect(list[1]?.name).toBe("Period 1");
    expect(JSON.parse(localStorage.getItem(SESSIONS_STORAGE_KEY) || "[]")).toHaveLength(2);

    await deleteSession(second.id);
    const afterDelete = await listSessions();
    expect(afterDelete.map((s) => s.id)).toEqual([first.id]);
  });

  it("uses a default name when name is blank and clones snapshot arrays", async () => {
    const speakers = [{ ...SPEAKERS[0]! }];
    const utterances = [{ ...UTTERANCES[0]! }];
    const saved = await saveSession("   ", {
      mode: "classroom",
      speakers,
      utterances,
    });
    speakers[0]!.name = "Mutated";
    utterances[0]!.text = "Mutated";

    expect(saved.name).toContain("classroom");
    const [loaded] = await listSessions();
    expect(loaded?.speakers[0]?.name).toBe("Teacher");
    expect(loaded?.utterances[0]?.text).toBe("Open to page 12.");
  });

  it("caps stored sessions at MAX_SAVED_SESSIONS by pruning the oldest", async () => {
    for (let i = 0; i < MAX_SAVED_SESSIONS + 5; i++) {
      vi.advanceTimersByTime(1000);
      await saveSession(`Session ${i}`, {
        mode: "table",
        speakers: SPEAKERS,
        utterances: UTTERANCES,
      });
    }

    const list = await listSessions();
    expect(list).toHaveLength(MAX_SAVED_SESSIONS);
    expect(list[0]?.name).toBe(`Session ${MAX_SAVED_SESSIONS + 4}`);
    expect(list[list.length - 1]?.name).toBe("Session 5");
  });

  it("falls back to localStorage when indexedDB.open fails", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = {
      open: () => {
        throw new Error("IDB disabled");
      },
    } as unknown as IDBFactory;

    await saveSession("Fallback Session", {
      mode: "solo",
      speakers: SPEAKERS,
      utterances: UTTERANCES,
    });
    const list = await listSessions();
    expect(list).toHaveLength(1);
    expect(list[0]?.name).toBe("Fallback Session");
  });
});
