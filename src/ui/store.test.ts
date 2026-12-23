import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Utterance } from "../types";
import { toHtml, toMarkdown } from "./ExportButtons";
import { groupUtterancesByTurn, highlightAlertWords } from "./TranscriptList";
import { VoxStreamDisplay, splitActiveWords } from "./VoxStreamDisplay";
import {
  addOrUpdateUtterance,
  addSpeaker,
  applyProfile,
  assignLatestUtteranceSpeaker,
  clampFont,
  clear,
  clearInterimUtterances,
  CROSSTALK_WINDOW_MS,
  disconnectAllDevices,
  dismissAlert,
  editText,
  generateRoomCode,
  generateRoomPin,
  getState,
  loadSession,
  loadSettings,
  loadTranscript,
  muteSpeaker,
  persist,
  removeDevice,
  SESSION_KEYS_STORAGE_KEY,
  setApiKey,
  setCustomVocabulary,
  setDeepgramKey,
  setListening,
  setSessionOnlyKeys,
  SETTINGS_KEY,
  toggleMuteSpeaker,
  TRANSCRIPT_KEY,
  regenerateRoomSecurity,
  relabel,
  removeSpeaker,
  renameSpeaker,
  resetStore,
  resetToAutoSpeaker,
  setActiveManualSpeaker,
  setActiveSpeaker,
  setRoomPin,
  upsertSpeaker,
  setAlertChime,
  setAlertWords,
  setCustomColors,
  setFinalOnlyMode,
  setFontFamily,
  setFontPx,
  setReadingRuler,
  setRogerDisconnected,
  setShowJumpToLive,
  setShowExportShelf,
  setShowGazeHud,
  setShowClassroomCues,
  setShowKeywordAlerts,
  setShowOnGlassControls,
  setShowQuickReply,
  setShowSignalMeter,
  setShowSpeakerLabels,
  setShowStarButtons,
  setTheme,
  setWordSpacing,
  starLatestUtterance,
  toggleStarUtterance,
  updateAudioLevel,
} from "./store";

function utter(id: string, text: string, speakerId: string | null, final: boolean): Utterance {
  return { id, text, startMs: 0, endMs: 1, speakerId, final };
}

beforeEach(() => resetStore());

describe("addOrUpdateUtterance", () => {
  it("adds a new utterance", () => {
    addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
    expect(getState().utterances).toHaveLength(1);
  });

  it("upserts by id without duplicating", () => {
    addOrUpdateUtterance(utter("u1", "Hel", "s1", false));
    addOrUpdateUtterance(utter("u1", "Hello there", "s1", true));
    const all = getState().utterances;
    expect(all).toHaveLength(1);
    expect(all[0]?.text).toBe("Hello there");
    expect(all[0]?.final).toBe(true);
  });

  it("creates a speaker entry for unknown speaker ids", () => {
    addOrUpdateUtterance(utter("u1", "Hi", "sx", true));
    expect(getState().speakers.some((s) => s.id === "sx")).toBe(true);
  });

  it("removes interim utterance when empty or whitespace-only text arrives", () => {
    addOrUpdateUtterance(utter("u1", "Some speech", "s1", true));
    addOrUpdateUtterance(utter("interim-1", "listening...", "s1", false));
    expect(getState().utterances).toHaveLength(2);

    addOrUpdateUtterance(utter("interim-1", "", "s1", false));
    expect(getState().utterances).toHaveLength(1);
    expect(getState().utterances[0]?.id).toBe("u1");

    // Also test whitespace-only text
    addOrUpdateUtterance(utter("interim-2", "hello", "s1", false));
    expect(getState().utterances).toHaveLength(2);
    addOrUpdateUtterance(utter("interim-2", "   ", "s1", false));
    expect(getState().utterances).toHaveLength(1);
    expect(getState().utterances[0]?.id).toBe("u1");
  });
});

describe("relabel", () => {
  it("moves only the listed ids to the new speaker", () => {
    addOrUpdateUtterance(utter("u1", "One", "s1", true));
    addOrUpdateUtterance(utter("u2", "Two", "s1", true));
    relabel(["u1"], "s2");
    const byId = new Map(getState().utterances.map((u) => [u.id, u.speakerId]));
    expect(byId.get("u1")).toBe("s2");
    expect(byId.get("u2")).toBe("s1");
  });

  it("ignores ids that do not exist", () => {
    addOrUpdateUtterance(utter("u1", "One", "s1", true));
    relabel(["missing"], "s2");
    expect(getState().utterances[0]?.speakerId).toBe("s1");
  });
});

describe("editText", () => {
  it("changes only the matching utterance", () => {
    addOrUpdateUtterance(utter("u1", "One", "s1", true));
    addOrUpdateUtterance(utter("u2", "Two", "s1", true));
    editText("u2", "Two edited");
    expect(getState().utterances[1]?.text).toBe("Two edited");
    expect(getState().utterances[0]?.text).toBe("One");
  });
});

describe("renameSpeaker", () => {
  it("renames the speaker", () => {
    upsertSpeaker({ id: "s1", name: "Mom" });
    renameSpeaker("s1", "Grandma");
    expect(getState().speakers.find((s) => s.id === "s1")?.name).toBe("Grandma");
  });
});

describe("clear", () => {
  it("removes utterances but keeps speakers", () => {
    addOrUpdateUtterance(utter("u1", "One", "s1", true));
    clear();
    expect(getState().utterances).toHaveLength(0);
    expect(getState().speakers.length).toBeGreaterThan(0);
  });
});

describe("clearInterimUtterances", () => {
  it("removes all non-final utterances while preserving final utterances", () => {
    addOrUpdateUtterance(utter("u1", "Final 1", "s1", true));
    addOrUpdateUtterance(utter("u2", "Interim 1", "s1", false));
    addOrUpdateUtterance(utter("u3", "Final 2", "s2", true));
    expect(getState().utterances).toHaveLength(3);

    clearInterimUtterances();
    const remaining = getState().utterances;
    expect(remaining).toHaveLength(2);
    expect(remaining.map((u) => u.id)).toEqual(["u1", "u3"]);
    expect(remaining.every((u) => u.final)).toBe(true);
  });
});

describe("setFontPx and clampFont", () => {
  it("clamps to 20-120", () => {
    setFontPx(10);
    expect(getState().settings.fontPx).toBe(20);
    setFontPx(200);
    expect(getState().settings.fontPx).toBe(120);
    setFontPx(40);
    expect(getState().settings.fontPx).toBe(40);
  });

  it("clampFont(150) returns 120", () => {
    expect(clampFont(150)).toBe(120);
  });
});

describe("activeManualSpeaker", () => {
  it("setActiveManualSpeaker auto-assigns speaker on addOrUpdateUtterance when speakerId is null", () => {
    setActiveManualSpeaker("s2");
    expect(getState().activeManualSpeakerId).toBe("s2");
    addOrUpdateUtterance(utter("u1", "Hello", null, true));
    expect(getState().utterances[0]?.speakerId).toBe("s2");
  });

  it("does not override an explicit speakerId", () => {
    setActiveManualSpeaker("s2");
    addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
    expect(getState().utterances[0]?.speakerId).toBe("s1");
  });

  it("clearing manual lock falls back to the held conversational turn", () => {
    upsertSpeaker({ id: "s1", name: "Speaker 1" });
    setActiveManualSpeaker("s2");
    setActiveManualSpeaker(null);
    addOrUpdateUtterance(utter("u1", "Hello", null, true));
    // No more "Unknown Speaker" rows: the held turn (default s1) carries on.
    expect(getState().utterances[0]?.speakerId).toBe("s1");
  });

  it("assignLatestUtteranceSpeaker relabels latest and locks speaker", () => {
    addOrUpdateUtterance(utter("u1", "First", "s1", true));
    addOrUpdateUtterance(utter("u2", "Latest", "s1", true));
    assignLatestUtteranceSpeaker("s3");
    expect(getState().activeManualSpeakerId).toBe("s3");
    expect(getState().utterances[1]?.speakerId).toBe("s3");
    expect(getState().utterances[0]?.speakerId).toBe("s1");
  });

  it("assignLatestUtteranceSpeaker does not relabel a stale epoch utterance (>15s old)", () => {
    const old = Date.now() - 20_000;
    addOrUpdateUtterance({ id: "u1", text: "Old", startMs: old, endMs: old, speakerId: "s1", final: true });
    assignLatestUtteranceSpeaker("s2");
    expect(getState().activeManualSpeakerId).toBe("s2");
    expect(getState().utterances[0]?.speakerId).toBe("s1");
  });
});

describe("speaker turn hold", () => {
  it("assigns null-speaker utterances to the default first speaker", () => {
    upsertSpeaker({ id: "s1", name: "Speaker 1" });
    addOrUpdateUtterance(utter("u1", "Hello", null, true));
    expect(getState().utterances[0]?.speakerId).toBe("s1");
    expect(getState().currentSpeakerId).toBe("s1");
    expect(getState().lastSpeechTimestamp).toBeGreaterThan(0);
  });

  it("keeps one person talking across many sentences on the same speaker", () => {
    upsertSpeaker({ id: "s1", name: "Speaker 1" });
    addOrUpdateUtterance(utter("u1", "hi", null, true));
    addOrUpdateUtterance(utter("u2", "how was your day", null, true));
    addOrUpdateUtterance(utter("u3", "pass the salt", null, true));
    const ids = getState().utterances.map((u) => u.speakerId);
    expect(ids).toEqual(["s1", "s1", "s1"]);
  });

  it("an explicit speaker switches the turn and later nulls follow it", () => {
    addOrUpdateUtterance(utter("u1", "hi mom", null, true));
    addOrUpdateUtterance(utter("u2", "hey there", "s2", true));
    expect(getState().currentSpeakerId).toBe("s2");
    addOrUpdateUtterance(utter("u3", "still dad talking", null, true));
    expect(getState().utterances[2]?.speakerId).toBe("s2");
  });

  it("manual lock still wins over the held turn", () => {
    addOrUpdateUtterance(utter("u1", "hi", "s1", true));
    setActiveManualSpeaker("s3");
    addOrUpdateUtterance(utter("u2", "hello", null, true));
    expect(getState().utterances[1]?.speakerId).toBe("s3");
  });

  it("setActiveSpeaker switches the turn, locks, and relabels recent speech", () => {
    addOrUpdateUtterance(utter("u1", "First", "s1", true));
    addOrUpdateUtterance(utter("u2", "Latest", "s1", true));
    setActiveSpeaker("s2");
    expect(getState().currentSpeakerId).toBe("s2");
    expect(getState().activeManualSpeakerId).toBe("s2");
    expect(getState().utterances[1]?.speakerId).toBe("s2");
    expect(getState().utterances[0]?.speakerId).toBe("s1");
    // Future null speech follows the new turn.
    addOrUpdateUtterance(utter("u3", "More from dad", null, true));
    expect(getState().utterances[2]?.speakerId).toBe("s2");
  });

  it("setActiveSpeaker does not relabel a stale epoch utterance (>15s old)", () => {
    const old = Date.now() - 20_000;
    addOrUpdateUtterance({ id: "u1", text: "Old", startMs: old, endMs: old, speakerId: "s1", final: true });
    setActiveSpeaker("s2");
    expect(getState().currentSpeakerId).toBe("s2");
    expect(getState().utterances[0]?.speakerId).toBe("s1");
  });

  it("live interim updates move to the end so words append to the current turn", () => {
    addOrUpdateUtterance(utter("live", "Hel", "s1", false));
    addOrUpdateUtterance(utter("f1", "Done sentence", "s1", true));
    addOrUpdateUtterance({ id: "live", text: "Hello there", startMs: 0, endMs: 1, speakerId: "s1", final: false });
    const ids = getState().utterances.map((u) => u.id);
    expect(ids).toEqual(["f1", "live"]);
  });
});

describe("groupUtterancesByTurn", () => {
  it("groups consecutive utterances from the same speaker into one block", () => {
    const blocks = groupUtterancesByTurn([
      utter("u1", "hi", "s1", true),
      utter("u2", "how was your day", "s1", true),
      utter("u3", "pass the salt", "s1", true),
    ]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.speakerId).toBe("s1");
    expect(blocks[0]?.utterances).toHaveLength(3);
  });

  it("starts a new block when the speaker changes", () => {
    const blocks = groupUtterancesByTurn([
      utter("u1", "hi", "s1", true),
      utter("u2", "hey", "s2", true),
      utter("u3", "how are you", "s1", true),
    ]);
    expect(blocks.map((b) => b.speakerId)).toEqual(["s1", "s2", "s1"]);
  });

  it("appends live interim words to the current speaker block", () => {
    const blocks = groupUtterancesByTurn([
      utter("u1", "hi", "s1", true),
      utter("live", "and another", "s1", false),
    ]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.utterances.map((u) => u.id)).toEqual(["u1", "live"]);
  });

  it("hides empty cleared-interim rows", () => {
    const blocks = groupUtterancesByTurn([
      utter("u1", "hi", "s1", true),
      { id: "live", text: "   ", startMs: 0, endMs: 1, speakerId: "s1", final: false },
    ]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.utterances).toHaveLength(1);
  });
});

describe("alertWords", () => {
  it("detects alert word and populates lastAlertMatch with flash", () => {
    setAlertWords("Alex, dinner");
    addOrUpdateUtterance(utter("u1", "Hey Alex come here", "s1", true));
    const m = getState().lastAlertMatch;
    expect(m).not.toBeNull();
    expect(m?.word.toLowerCase()).toBe("alex");
    expect(m?.speakerName).toBe(getState().speakers.find((s) => s.id === "s1")?.name);
    expect(typeof m?.timestamp).toBe("number");
    expect(getState().flashActive).toBe(true);
  });

  it("matches case-insensitively and by prefix", () => {
    setAlertWords("ann");
    addOrUpdateUtterance(utter("u1", "Anna is speaking", "s1", true));
    expect(getState().lastAlertMatch?.word).toBe("ann");
  });

  it("does not match unrelated text and dismissAlert clears", () => {
    setAlertWords("Alex");
    addOrUpdateUtterance(utter("u1", "Nothing here", "s1", true));
    expect(getState().lastAlertMatch).toBeNull();
    addOrUpdateUtterance(utter("u2", "Alex!", "s1", true));
    expect(getState().lastAlertMatch).not.toBeNull();
    dismissAlert();
    expect(getState().lastAlertMatch).toBeNull();
  });

  it("defaults are empty alertWords, showTableRadar true, and showSpeakerLabels true", () => {
    expect(getState().settings.alertWords).toBe("");
    expect(getState().settings.showTableRadar).toBe(true);
    expect(getState().settings.showSpeakerLabels).toBe(true);
  });
});

describe("setShowSpeakerLabels", () => {
  it("updates showSpeakerLabels setting", () => {
    expect(getState().settings.showSpeakerLabels).toBe(true);
    setShowSpeakerLabels(false);
    expect(getState().settings.showSpeakerLabels).toBe(false);
    setShowSpeakerLabels(true);
    expect(getState().settings.showSpeakerLabels).toBe(true);
  });
});

describe("toggleStarUtterance", () => {
  it("toggles starred on and off", () => {
    addOrUpdateUtterance(utter("u1", "Important", "s1", true));
    expect(getState().utterances[0]?.starred).toBeFalsy();
    toggleStarUtterance("u1");
    expect(getState().utterances[0]?.starred).toBe(true);
    toggleStarUtterance("u1");
    expect(getState().utterances[0]?.starred).toBe(false);
  });

  it("only stars the matching utterance", () => {
    addOrUpdateUtterance(utter("u1", "One", "s1", true));
    addOrUpdateUtterance(utter("u2", "Two", "s1", true));
    toggleStarUtterance("u2");
    expect(getState().utterances[0]?.starred).toBeFalsy();
    expect(getState().utterances[1]?.starred).toBe(true);
  });
});

describe("starred highlights in exports", () => {
  it("toMarkdown puts Starred Highlights before full transcript", () => {
    addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
    addOrUpdateUtterance(utter("u2", "Key moment", "s2", true));
    toggleStarUtterance("u2");
    const md = toMarkdown(getState().utterances, getState().speakers);
    expect(md).toContain("★ Starred Highlights");
    expect(md).toContain("Key moment");
    expect(md.indexOf("★ Starred Highlights")).toBeLessThan(md.indexOf("Hello"));
  });

  it("toHtml puts Starred Highlights before full transcript", () => {
    addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
    addOrUpdateUtterance(utter("u2", "Key moment", "s2", true));
    toggleStarUtterance("u2");
    const html = toHtml(getState().utterances, getState().speakers);
    expect(html).toContain("★ Starred Highlights");
    expect(html).toContain("Key moment");
    expect(html.indexOf("★ Starred Highlights")).toBeLessThan(html.lastIndexOf("Key moment"));
  });

  it("exports omit highlights section when nothing is starred", () => {
    addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
    expect(toMarkdown(getState().utterances, getState().speakers)).not.toContain("Starred Highlights");
    expect(toHtml(getState().utterances, getState().speakers)).not.toContain("Starred Highlights");
  });
});

describe("applyProfile theme preservation", () => {
  it.each(["dinner", "classroom", "lecture", "evening", "high-visibility"] as const)(
    "profile %s preserves the active theme",
    (profile) => {
      setTheme("cyan-on-black");
      const before = getState().settings.customColors;
      applyProfile(profile);
      expect(getState().settings.theme).toBe("cyan-on-black");
      expect(getState().settings.customColors).toEqual(before);
    }
  );

  it("preserves custom palette colors", () => {
    setCustomColors({ bg: "#101010", fg: "#f0f0f0", border: "#f0f0f0", panel: "#181818" });
    applyProfile("high-visibility");
    expect(getState().settings.theme).toBe("custom");
    expect(getState().settings.customColors).toEqual({
      bg: "#101010",
      fg: "#f0f0f0",
      border: "#f0f0f0",
      panel: "#181818",
    });
  });
});

describe("applyProfile classroom", () => {
  it("configures mode: classroom, showSpeakerLabels: false, speakerFlash: false, and preserves the existing theme", () => {
    setTheme("amber-on-dark");
    applyProfile("classroom");
    const s = getState().settings;
    expect(s.mode).toBe("classroom");
    expect(s.showSpeakerLabels).toBe(false);
    expect(s.speakerFlash).toBe(false);
    expect(s.fontPx).toBe(52);
    expect(s.fontWeight).toBe("bold");
    expect(s.lineSpacing).toBe(1.8);
    expect(s.stereoMode).toBe(false);
    expect(s.showTableRadar).toBe(false);
    expect(s.theme).toBe("amber-on-dark");
  });
});

describe("highlightAlertWords", () => {
  it("wraps matched words in mark.alert-word-mark", () => {
    const html = renderToStaticMarkup(highlightAlertWords("Hey Alex come", "Alex", false));
    expect(html).toContain('class="alert-word-mark"');
    expect(html).toContain("Alex");
  });

  it("preserves bionic markup inside and outside marks", () => {
    const html = renderToStaticMarkup(highlightAlertWords("Hello Alex", "Alex", true));
    expect(html).toContain('class="alert-word-mark"');
    expect(html).toContain("bionic-word");
    expect(html).toContain("<strong");
  });

  it("renders plain text when no alert words configured", () => {
    const html = renderToStaticMarkup(highlightAlertWords("Hello world", "", false));
    expect(html).toContain("Hello world");
    expect(html).not.toContain("alert-word-mark");
  });
});

describe("resetToAutoSpeaker and Auto speaker tracking", () => {
  it("resetToAutoSpeaker clears activeManualSpeakerId and resets to fallback speaker", () => {
    upsertSpeaker({ id: "s1", name: "Speaker 1" });
    setActiveSpeaker("s3");
    expect(getState().activeManualSpeakerId).toBe("s3");
    expect(getState().currentSpeakerId).toBe("s3");

    resetToAutoSpeaker();
    expect(getState().activeManualSpeakerId).toBeNull();
    expect(getState().currentSpeakerId).toBe("s1");
    expect(getState().latestSpeakerId).toBe("s1");
  });

  it("resetToAutoSpeaker resets to audioLevel.activeSpeakerId if present", () => {
    setActiveSpeaker("s3");
    updateAudioLevel({ left: 75, right: 20, activeSpeakerId: "s2" });

    // With manual lock on s3, updateAudioLevel didn't change currentSpeakerId
    expect(getState().currentSpeakerId).toBe("s3");

    resetToAutoSpeaker();
    expect(getState().activeManualSpeakerId).toBeNull();
    expect(getState().currentSpeakerId).toBe("s2");
    expect(getState().latestSpeakerId).toBe("s2");
  });

  it("updateAudioLevel switches currentSpeakerId and latestSpeakerId in auto mode", () => {
    expect(getState().activeManualSpeakerId).toBeNull();
    expect(getState().currentSpeakerId).toBe("s1");

    updateAudioLevel({ left: 20, right: 80, activeSpeakerId: "s2" });
    expect(getState().currentSpeakerId).toBe("s2");
    expect(getState().latestSpeakerId).toBe("s2");

    // Null-speaker utterances now inherit the auto-detected speaker
    addOrUpdateUtterance(utter("u1", "Auto speaker words", null, true));
    expect(getState().utterances[0]?.speakerId).toBe("s2");
  });

  it("updateAudioLevel does not override activeManualSpeakerId when locked", () => {
    setActiveSpeaker("s1");
    expect(getState().activeManualSpeakerId).toBe("s1");

    updateAudioLevel({ left: 10, right: 90, activeSpeakerId: "s2" });
    expect(getState().activeManualSpeakerId).toBe("s1");
    expect(getState().currentSpeakerId).toBe("s1");
  });

  it("relabel updates currentSpeakerId in auto mode when latest utterance is relabeled", () => {
    expect(getState().activeManualSpeakerId).toBeNull();
    addOrUpdateUtterance(utter("u1", "First utterance", "s1", true));
    expect(getState().currentSpeakerId).toBe("s1");

    relabel(["u1"], "s3");
    expect(getState().currentSpeakerId).toBe("s3");
    expect(getState().utterances[0]?.speakerId).toBe("s3");
  });

  it("relabel does not override currentSpeakerId when manual lock is active", () => {
    setActiveSpeaker("s2");
    addOrUpdateUtterance(utter("u1", "First utterance", "s2", true));
    expect(getState().currentSpeakerId).toBe("s2");

    relabel(["u1"], "s3");
    // Utterance is relabeled to s3, but current speaker lock remains on s2
    expect(getState().utterances[0]?.speakerId).toBe("s3");
    expect(getState().currentSpeakerId).toBe("s2");
    expect(getState().activeManualSpeakerId).toBe("s2");
  });
});

describe("finalOnlyMode and readingRuler settings", () => {
  it("setFinalOnlyMode and setReadingRuler update settings", () => {
    expect(getState().settings.finalOnlyMode).toBe(false);
    expect(getState().settings.readingRuler).toBe(false);

    setFinalOnlyMode(true);
    expect(getState().settings.finalOnlyMode).toBe(true);

    setReadingRuler(true);
    expect(getState().settings.readingRuler).toBe(true);

    setFinalOnlyMode(false);
    expect(getState().settings.finalOnlyMode).toBe(false);

    setReadingRuler(false);
    expect(getState().settings.readingRuler).toBe(false);
  });
});

describe("rogerDisconnected state", () => {
  it("setRogerDisconnected updates store", () => {
    expect(getState().rogerDisconnected).toBe(false);
    setRogerDisconnected(true);
    expect(getState().rogerDisconnected).toBe(true);
    setRogerDisconnected(false);
    expect(getState().rogerDisconnected).toBe(false);
  });
});

describe("persist QuotaExceededError recovery", () => {
  it("persist recovers from QuotaExceededError", () => {
    // Add 250 utterances
    for (let i = 0; i < 250; i++) {
      addOrUpdateUtterance(utter(`u${i}`, `Text ${i}`, "s1", true));
    }
    expect(getState().utterances.length).toBe(250);

    const storage = new Map<string, string>();
    let quotaCallCount = 0;
    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === "alt.transcript.v3") {
          quotaCallCount++;
          if (quotaCallCount === 1) {
            const err = new Error("QuotaExceededError");
            err.name = "QuotaExceededError";
            throw err;
          }
        }
        storage.set(k, v);
      },
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };

    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;

    try {
      expect(() => persist()).not.toThrow();

      // Verify that after recovery, localStorage contains rolling window of 200 utterances
      const saved = JSON.parse(mockLocalStorage.getItem("alt.transcript.v3") || "{}");
      expect(saved.utterances).toHaveLength(200);
      expect(saved.utterances[199]?.id).toBe("u249");
      expect(saved.utterances[0]?.id).toBe("u50");

      // Verify that runtime memory is intact with all 250 utterances
      expect(getState().utterances).toHaveLength(250);
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });
});

describe("wordSpacing and alertChime settings", () => {
  it("setWordSpacing updates settings", () => {
    expect(getState().settings.wordSpacing).toBe("normal");
    setWordSpacing("wide");
    expect(getState().settings.wordSpacing).toBe("wide");
    setWordSpacing("extra-wide");
    expect(getState().settings.wordSpacing).toBe("extra-wide");
    setWordSpacing("normal");
    expect(getState().settings.wordSpacing).toBe("normal");
  });

  it("setAlertChime updates settings", () => {
    expect(getState().settings.alertChime).toBe(true);
    setAlertChime(false);
    expect(getState().settings.alertChime).toBe(false);
    setAlertChime(true);
    expect(getState().settings.alertChime).toBe(true);
  });
});

describe("starLatestUtterance", () => {
  it("does not throw when utterances are empty", () => {
    expect(() => starLatestUtterance()).not.toThrow();
  });

  it("stars the last finalized utterance", () => {
    addOrUpdateUtterance(utter("u1", "First utterance", "s1", true));
    addOrUpdateUtterance(utter("u2", "Second utterance", "s2", true));
    addOrUpdateUtterance(utter("u3-live", "Interim utterance", "s1", false));

    starLatestUtterance();

    const u2 = getState().utterances.find((u) => u.id === "u2");
    expect(u2?.starred).toBe(true);

    const u1 = getState().utterances.find((u) => u.id === "u1");
    expect(u1?.starred).toBeUndefined();

    // Calling again unstars it
    starLatestUtterance();
    const u2After = getState().utterances.find((u) => u.id === "u2");
    expect(u2After?.starred).toBe(false);
  });

  it("ignores unfinalized utterances and stars the prior finalized utterance", () => {
    addOrUpdateUtterance(utter("u1", "Only finalized", "s1", true));
    addOrUpdateUtterance(utter("u2-live", "Streaming speech", "s1", false));

    starLatestUtterance();
    expect(getState().utterances.find((u) => u.id === "u1")?.starred).toBe(true);
    expect(getState().utterances.find((u) => u.id === "u2-live")?.starred).toBeUndefined();
  });
});

describe("lexend font loading and settings parsing", () => {
  it("setFontFamily sets lexend", () => {
    setFontFamily("lexend");
    expect(getState().settings.fontFamily).toBe("lexend");
  });

  it("loadSettings parses lexend, wordSpacing, and alertChime from storage", () => {
    const storage = new Map<string, string>();
    storage.set(
      "alt.settings.v3",
      JSON.stringify({
        fontFamily: "lexend",
        wordSpacing: "wide",
        alertChime: false,
      })
    );

    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };

    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;

    try {
      const loaded = loadSettings();
      expect(loaded.fontFamily).toBe("lexend");
      expect(loaded.wordSpacing).toBe("wide");
      expect(loaded.alertChime).toBe(false);
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it("loadSettings falls back to atkinson, normal, and true for invalid or missing values", () => {
    const storage = new Map<string, string>();
    storage.set(
      "alt.settings.v3",
      JSON.stringify({
        fontFamily: "unknown-font",
        wordSpacing: "invalid-spacing",
      })
    );

    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };

    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;

    try {
      const loaded = loadSettings();
      expect(loaded.fontFamily).toBe("atkinson");
      expect(loaded.wordSpacing).toBe("normal");
      expect(loaded.alertChime).toBe(true);
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });
});

describe("feature toggle settings", () => {
  it("setShowQuickReply updates settings", () => {
    expect(getState().settings.showQuickReply).toBe(true);
    setShowQuickReply(false);
    expect(getState().settings.showQuickReply).toBe(false);
    setShowQuickReply(true);
    expect(getState().settings.showQuickReply).toBe(true);
  });

  it("setShowSignalMeter updates settings", () => {
    expect(getState().settings.showSignalMeter).toBe(true);
    setShowSignalMeter(false);
    expect(getState().settings.showSignalMeter).toBe(false);
    setShowSignalMeter(true);
    expect(getState().settings.showSignalMeter).toBe(true);
  });

  it("setShowStarButtons updates settings", () => {
    expect(getState().settings.showStarButtons).toBe(true);
    setShowStarButtons(false);
    expect(getState().settings.showStarButtons).toBe(false);
    setShowStarButtons(true);
    expect(getState().settings.showStarButtons).toBe(true);
  });

  it("setShowOnGlassControls updates settings", () => {
    expect(getState().settings.showOnGlassControls).toBe(true);
    setShowOnGlassControls(false);
    expect(getState().settings.showOnGlassControls).toBe(false);
    setShowOnGlassControls(true);
    expect(getState().settings.showOnGlassControls).toBe(true);
  });

  it("setShowKeywordAlerts updates settings", () => {
    expect(getState().settings.showKeywordAlerts).toBe(true);
    setShowKeywordAlerts(false);
    expect(getState().settings.showKeywordAlerts).toBe(false);
    setShowKeywordAlerts(true);
    expect(getState().settings.showKeywordAlerts).toBe(true);
  });

  it("setShowJumpToLive updates settings", () => {
    expect(getState().settings.showJumpToLive).toBe(true);
    setShowJumpToLive(false);
    expect(getState().settings.showJumpToLive).toBe(false);
    setShowJumpToLive(true);
    expect(getState().settings.showJumpToLive).toBe(true);
  });

  it("showExportShelf defaults to false to maximize live caption screen room", () => {
    expect(getState().settings.showExportShelf).toBe(false);
  });

  it("setShowExportShelf updates settings and persists properly", () => {
    expect(getState().settings.showExportShelf).toBe(false);
    setShowExportShelf(true);
    expect(getState().settings.showExportShelf).toBe(true);
    setShowExportShelf(false);
    expect(getState().settings.showExportShelf).toBe(false);
  });

  it("showGazeHud defaults to true", () => {
    expect(getState().settings.showGazeHud).toBe(true);
  });

  it("setShowGazeHud updates settings and persists properly", () => {
    expect(getState().settings.showGazeHud).toBe(true);
    setShowGazeHud(false);
    expect(getState().settings.showGazeHud).toBe(false);
    setShowGazeHud(true);
    expect(getState().settings.showGazeHud).toBe(true);
  });

  it("loadSettings parses feature toggles and defaults missing values to true", () => {
    const storage = new Map<string, string>();
    storage.set(
      "alt.settings.v3",
      JSON.stringify({
        showQuickReply: false,
        showSignalMeter: false,
        showStarButtons: false,
        showOnGlassControls: false,
        showKeywordAlerts: false,
        showJumpToLive: false,
      })
    );

    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };

    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;

    try {
      const loaded = loadSettings();
      expect(loaded.showQuickReply).toBe(false);
      expect(loaded.showSignalMeter).toBe(false);
      expect(loaded.showStarButtons).toBe(false);
      expect(loaded.showOnGlassControls).toBe(false);
      expect(loaded.showKeywordAlerts).toBe(false);
      expect(loaded.showJumpToLive).toBe(false);
      expect(loaded.showExportShelf).toBe(false);
      expect(loaded.showGazeHud).toBe(true); // defaults to true when missing
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it("loadSettings parses showGazeHud: false from localStorage", () => {
    const storage = new Map<string, string>();
    storage.set("alt.settings.v3", JSON.stringify({ showGazeHud: false }));
    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };

    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;

    try {
      const loaded = loadSettings();
      expect(loaded.showGazeHud).toBe(false);
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it("loadSettings parses showExportShelf: true from localStorage", () => {
    const storage = new Map<string, string>();
    storage.set("alt.settings.v3", JSON.stringify({ showExportShelf: true }));
    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };
    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;
    try {
      const loaded = loadSettings();
      expect(loaded.showExportShelf).toBe(true);
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });

  describe("persist and loadTranscript interim filtering", () => {
    it("persist filters out non-final utterances so they are never written to localStorage", () => {
      const storage = new Map<string, string>();
      const mockLocalStorage = {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
        clear: () => storage.clear(),
        key: (i: number) => Array.from(storage.keys())[i] ?? null,
        get length() {
          return storage.size;
        },
      };

      const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
      (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;

      try {
        addOrUpdateUtterance(utter("u1", "Final one", "s1", true));
        addOrUpdateUtterance(utter("u2", "Interim text", "s1", false));
        persist();

        const raw = storage.get(TRANSCRIPT_KEY);
        expect(raw).toBeDefined();
        const parsed = JSON.parse(raw!) as { utterances: Utterance[] };
        expect(parsed.utterances).toHaveLength(1);
        expect(parsed.utterances[0]?.id).toBe("u1");
        expect(parsed.utterances[0]?.final).toBe(true);
      } finally {
        if (prevStorage !== undefined) {
          (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
        } else {
          delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
        }
      }
    });

    it("loadTranscript filters out any non-final utterances from raw localStorage", () => {
      const storage = new Map<string, string>();
      storage.set(
        TRANSCRIPT_KEY,
        JSON.stringify({
          speakers: [{ id: "s1", name: "Speaker 1", color: "#fff", position: "left" }],
          utterances: [
            { id: "u1", text: "Final text", startMs: 0, endMs: 100, speakerId: "s1", final: true },
            { id: "u2", text: "I'm not", startMs: 100, endMs: 200, speakerId: "s1", final: false },
          ],
        })
      );

      const mockLocalStorage = {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
        clear: () => storage.clear(),
        key: (i: number) => Array.from(storage.keys())[i] ?? null,
        get length() {
          return storage.size;
        },
      };

      const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
      (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;

      try {
        const result = loadTranscript();
        expect(result.utterances).toHaveLength(1);
        expect(result.utterances[0]?.id).toBe("u1");
        expect(result.utterances[0]?.final).toBe(true);
      } finally {
        if (prevStorage !== undefined) {
          (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
        } else {
          delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
        }
      }
    });
  });
});

describe("Room Security & PIN Generation", () => {
  it("generateRoomCode creates TABLE- prefix with 6 uppercase alphanumeric chars", () => {
    const code = generateRoomCode();
    expect(code).toMatch(/^TABLE-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  });

  it("generateRoomPin creates 4-digit numeric string", () => {
    const pin = generateRoomPin();
    expect(pin).toMatch(/^\d{4}$/);
    const num = Number.parseInt(pin, 10);
    expect(num).toBeGreaterThanOrEqual(1000);
    expect(num).toBeLessThanOrEqual(9999);
  });

  it("regenerateRoomSecurity generates fresh roomCode and roomPin", () => {
    const { roomCode, roomPin } = regenerateRoomSecurity();
    const newSettings = getState().settings;

    expect(newSettings.roomCode).toBe(roomCode);
    expect(newSettings.roomPin).toBe(roomPin);
    expect(roomCode).toMatch(/^TABLE-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
    expect(roomPin).toMatch(/^\d{4}$/);
  });

  it("setRoomPin updates roomPin in settings", () => {
    setRoomPin("5432");
    expect(getState().settings.roomPin).toBe("5432");
  });

  it("loadSettings safely parses valid roomCode and roomPin or falls back to fresh generation", () => {
    const storage = new Map<string, string>();
    storage.set(
      "alt.settings.v3",
      JSON.stringify({
        roomCode: "TABLE-H7K2M9",
        roomPin: "4821",
      })
    );

    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };

    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;

    try {
      const s = loadSettings();
      expect(s.roomCode).toBe("TABLE-H7K2M9");
      expect(s.roomPin).toBe("4821");

      // Test with legacy/malformed roomCode (TABLE-101) and invalid PIN (abc)
      storage.set(
        "alt.settings.v3",
        JSON.stringify({
          roomCode: "TABLE-101",
          roomPin: "abc",
        })
      );
      const s2 = loadSettings();
      expect(s2.roomCode).toMatch(/^TABLE-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
      expect(s2.roomPin).toMatch(/^\d{4}$/);
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });
});

describe("Dynamic Speaker Management", () => {
  it("addSpeaker creates new speaker and assigns unique id", () => {
    const id1 = addSpeaker("Alice", "#ffd400", "left");
    expect(id1).toBeTruthy();
    const sp1 = getState().speakers.find((s) => s.id === id1);
    expect(sp1).toBeDefined();
    expect(sp1?.name).toBe("Alice");
    expect(sp1?.color).toBe("#ffd400");
    expect(sp1?.position).toBe("left");

    // Adding same name should yield unique disambiguated id
    const id2 = addSpeaker("Alice");
    expect(id2).not.toBe(id1);
    expect(getState().speakers).toHaveLength(2);
  });

  it("removeSpeaker removes speaker from store", () => {
    const id = addSpeaker("Bob", "#4fc3f7", "right");
    expect(getState().speakers.some((s) => s.id === id)).toBe(true);

    removeSpeaker(id);
    expect(getState().speakers.some((s) => s.id === id)).toBe(false);
  });

  it("upsertSpeaker adds new speaker or updates existing", () => {
    upsertSpeaker({ id: "phone_sarah", name: "Sarah", color: "#ce93d8", position: "across" });
    const sp = getState().speakers.find((s) => s.id === "phone_sarah");
    expect(sp).toBeDefined();
    expect(sp?.name).toBe("Sarah");
    expect(sp?.position).toBe("across");

    // Re-upserting with position 'none' preserves existing position
    upsertSpeaker({ id: "phone_sarah", name: "Sarah Phone", color: "#ce93d8", position: "none" });
    const updated = getState().speakers.find((s) => s.id === "phone_sarah");
    expect(updated?.name).toBe("Sarah Phone");
    expect(updated?.position).toBe("across");
  });

  it("loadTranscript cleans up legacy hardcoded speakers", () => {
    const storage = new Map<string, string>();
    storage.set(
      TRANSCRIPT_KEY,
      JSON.stringify({
        speakers: [
          { id: "s1", name: "Mom (Left)", color: "#ffd400", position: "left" },
          { id: "s2", name: "Dad (Right)", color: "#4fc3f7", position: "right" },
          { id: "s3", name: "Across Table", color: "#a5d6a7", position: "across" },
          { id: "s4", name: "Grandma", color: "#f48fb1", position: "none" },
        ],
        utterances: [
          { id: "u1", text: "Hello", startMs: 0, endMs: 100, speakerId: "s4", final: true },
        ],
      })
    );

    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };

    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;

    try {
      const result = loadTranscript();
      expect(result.speakers).toHaveLength(1);
      expect(result.speakers[0]?.name).toBe("Grandma");
      expect(result.speakers.some((s) => s.name === "Mom (Left)")).toBe(false);
      expect(result.speakers.some((s) => s.name === "Dad (Right)")).toBe(false);
      expect(result.speakers.some((s) => s.name === "Across Table")).toBe(false);
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });
});

describe("VoxStreamDisplay with connected phone speech", () => {
  it("displays interim speech from connected phones even when host microphone is idle (listening: false)", () => {
    resetStore();
    setListening(false); // Host mic is not listening!

    // Connected phone sends interim turn with stable id
    addOrUpdateUtterance({
      id: "phone-alice-171000",
      text: "Pass the cranberry sauce please",
      startMs: 1000,
      endMs: 2000,
      speakerId: "alice",
      final: false, // interim!
    });

    const html = renderToStaticMarkup(createElement(VoxStreamDisplay));

    // Should render the interim speech text
    expect(html).toContain("Pass the cranberry sauce please");
    expect(html).toContain("caption-sentence interim");
    expect(html).toContain("interim-cursor");
    expect(html).toContain("active-word-highlight karaoke-active");
    expect(html).toContain("cranberry sauce please");
    expect(html).toContain("vox-line-stabilizer line-stabilized-container");
  });

  it("splitActiveWords correctly partitions latest 2-3 words for active spotlight", () => {
    // 5 words -> split last 3
    const res1 = splitActiveWords("one two three four five", 3);
    expect(res1.head).toBe("one two ");
    expect(res1.tail).toBe("three four five");

    // <= 3 words -> whole text is tail
    const res2 = splitActiveWords("hello world", 3);
    expect(res2.head).toBe("");
    expect(res2.tail).toBe("hello world");

    // Single word
    const res3 = splitActiveWords("listening...", 3);
    expect(res3.head).toBe("");
    expect(res3.tail).toBe("listening...");

    // Empty / whitespace
    const res4 = splitActiveWords("   ", 3);
    expect(res4.head).toBe("   ");
    expect(res4.tail).toBe("");
  });

  it("finalizes phone interim turn cleanly when final packet arrives with identical turn id", () => {
    resetStore();
    setListening(false);

    // Interim chunk
    addOrUpdateUtterance({
      id: "phone-bob-999",
      text: "How are you",
      startMs: 100,
      endMs: 200,
      speakerId: "bob",
      final: false,
    });
    expect(getState().utterances).toHaveLength(1);
    expect(getState().utterances[0]?.final).toBe(false);

    // Final chunk with same turn id
    addOrUpdateUtterance({
      id: "phone-bob-999",
      text: "How are you doing today?",
      startMs: 100,
      endMs: 350,
      speakerId: "bob",
      final: true,
    });

    // Still only 1 utterance, now finalized
    expect(getState().utterances).toHaveLength(1);
    expect(getState().utterances[0]?.text).toBe("How are you doing today?");
    expect(getState().utterances[0]?.final).toBe(true);
  });
});

describe("Device muting and removal controls", () => {
  beforeEach(() => {
    resetStore();
  });

  it("initializes mutedSpeakerIds as an empty array", () => {
    expect(getState().mutedSpeakerIds).toEqual([]);
  });

  it("toggleMuteSpeaker toggles a speaker in and out of mutedSpeakerIds", () => {
    addSpeaker("Alice");
    const aliceId = getState().speakers[0]!.id;

    expect(getState().mutedSpeakerIds).not.toContain(aliceId);

    // Mute Alice
    toggleMuteSpeaker(aliceId);
    expect(getState().mutedSpeakerIds).toContain(aliceId);

    // Unmute Alice
    toggleMuteSpeaker(aliceId);
    expect(getState().mutedSpeakerIds).not.toContain(aliceId);
  });

  it("muteSpeaker explicitly mutes and unmutes a speaker", () => {
    addSpeaker("Bob");
    const bobId = getState().speakers[0]!.id;

    muteSpeaker(bobId, true);
    expect(getState().mutedSpeakerIds).toContain(bobId);

    // Repeated call is idempotent
    muteSpeaker(bobId, true);
    expect(getState().mutedSpeakerIds).toEqual([bobId]);

    // Unmute
    muteSpeaker(bobId, false);
    expect(getState().mutedSpeakerIds).not.toContain(bobId);

    // Repeated unmute is idempotent
    muteSpeaker(bobId, false);
    expect(getState().mutedSpeakerIds).toEqual([]);
  });

  it("removeDevice removes speaker from speakers and mutedSpeakerIds", () => {
    addSpeaker("Charlie");
    addSpeaker("David");
    const [sp1, sp2] = getState().speakers;
    expect(sp1).toBeDefined();
    expect(sp2).toBeDefined();

    // Mute sp1
    toggleMuteSpeaker(sp1!.id);
    expect(getState().mutedSpeakerIds).toContain(sp1!.id);

    // Remove sp1
    removeDevice(sp1!.id);
    expect(getState().speakers.some((s) => s.id === sp1!.id)).toBe(false);
    expect(getState().mutedSpeakerIds).not.toContain(sp1!.id);
    expect(getState().speakers).toHaveLength(1);
    expect(getState().speakers[0]!.id).toBe(sp2!.id);
  });

  it("disconnectAllDevices clears all speakers and mutedSpeakerIds", () => {
    addSpeaker("Elena");
    addSpeaker("Frank");
    const elenaId = getState().speakers[0]!.id;
    muteSpeaker(elenaId, true);

    expect(getState().speakers).toHaveLength(2);
    expect(getState().mutedSpeakerIds).toHaveLength(1);

    disconnectAllDevices();

    expect(getState().speakers).toHaveLength(0);
    expect(getState().mutedSpeakerIds).toHaveLength(0);
  });

  it("addOrUpdateUtterance drops utterances if effective speaker is muted", () => {
    addSpeaker("Grace");
    const graceId = getState().speakers[0]!.id;

    // Normal utterance arrives
    addOrUpdateUtterance({
      id: "u-grace-1",
      text: "Hello everyone!",
      startMs: 0,
      endMs: 1000,
      speakerId: graceId,
      final: true,
    });
    expect(getState().utterances).toHaveLength(1);
    expect(getState().utterances[0]!.text).toBe("Hello everyone!");

    // Mute Grace
    muteSpeaker(graceId, true);

    // New utterance from Grace arrives while muted
    addOrUpdateUtterance({
      id: "u-grace-2",
      text: "Can you hear me?",
      startMs: 1500,
      endMs: 2500,
      speakerId: graceId,
      final: true,
    });

    // Should be dropped! Utterance count still 1
    expect(getState().utterances).toHaveLength(1);
    expect(getState().utterances.some((u) => u.id === "u-grace-2")).toBe(false);

    // Unmute Grace
    muteSpeaker(graceId, false);

    // New utterance from Grace arrives after unmute
    addOrUpdateUtterance({
      id: "u-grace-3",
      text: "I am back!",
      startMs: 3000,
      endMs: 4000,
      speakerId: graceId,
      final: true,
    });

    // Should be added
    expect(getState().utterances).toHaveLength(2);
    expect(getState().utterances[1]!.text).toBe("I am back!");
  });
});

describe("default theme is white-on-black", () => {
  function withMockStorage(json: string | null, fn: () => void): void {
    const storage = new Map<string, string>();
    if (json !== null) {
      storage.set("alt.settings.v3", json);
    }
    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };
    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;
    try {
      fn();
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  }

  it("defaults getState().settings.theme to white-on-black", () => {
    expect(getState().settings.theme).toBe("white-on-black");
  });

  it("loadSettings() with missing theme defaults to white-on-black", () => {
    withMockStorage(JSON.stringify({ fontPx: 40 }), () => {
      expect(loadSettings().theme).toBe("white-on-black");
    });
    withMockStorage(null, () => {
      expect(loadSettings().theme).toBe("white-on-black");
    });
  });

  it("loadSettings() migrates stored yellow-on-black to white-on-black", () => {
    withMockStorage(JSON.stringify({ theme: "yellow-on-black" }), () => {
      expect(loadSettings().theme).toBe("white-on-black");
    });
    withMockStorage(JSON.stringify({ theme: "yellow-on-black", settingsVersion: 3 }), () => {
      expect(loadSettings().theme).toBe("white-on-black");
    });
  });

  it("loadSettings() preserves yellow-on-black when settingsVersion is 4", () => {
    withMockStorage(JSON.stringify({ theme: "yellow-on-black", settingsVersion: 4 }), () => {
      const loaded = loadSettings();
      expect(loaded.theme).toBe("yellow-on-black");
      expect(loaded.settingsVersion).toBe(4);
    });
  });

  it("first speaker auto-assigned color is sky blue, not yellow", () => {
    const id = addSpeaker("Alice");
    const sp = getState().speakers.find((s) => s.id === id);
    expect(sp?.color).toBe("#4fc3f7");
    expect(sp?.color).not.toBe("#ffd400");
  });
});

describe("showClassroomCues setting", () => {
  it("defaults to true", () => {
    expect(getState().settings.showClassroomCues).toBe(true);
  });

  it("setShowClassroomCues updates settings", () => {
    setShowClassroomCues(false);
    expect(getState().settings.showClassroomCues).toBe(false);
    setShowClassroomCues(true);
    expect(getState().settings.showClassroomCues).toBe(true);
  });

  it("loadSettings parses showClassroomCues and defaults missing values to true", () => {
    const storage = new Map<string, string>();
    storage.set("alt.settings.v3", JSON.stringify({ showClassroomCues: false }));
    const mockLocalStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size;
      },
    };
    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;
    try {
      expect(loadSettings().showClassroomCues).toBe(false);
      storage.set("alt.settings.v3", JSON.stringify({}));
      expect(loadSettings().showClassroomCues).toBe(true);
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });
});

describe("crossTalkSpeakers", () => {
  it("defaults to an empty array", () => {
    expect(getState().crossTalkSpeakers).toEqual([]);
  });

  it("stays empty when only one speaker is active", () => {
    upsertSpeaker({ id: "s1", name: "Alice" });
    addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
    addOrUpdateUtterance(utter("u2", "Still me talking", "s1", true));
    expect(getState().crossTalkSpeakers).toEqual([]);
  });

  it("lists resolved speaker names when two speakers talk within 2000ms", () => {
    upsertSpeaker({ id: "s1", name: "Alice" });
    upsertSpeaker({ id: "s2", name: "Bob" });
    addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
    expect(getState().crossTalkSpeakers).toEqual([]);
    addOrUpdateUtterance(utter("u2", "Hi there", "s2", true));
    expect(getState().crossTalkSpeakers).toEqual(["Alice", "Bob"]);
  });

  it("drops speakers whose activity is older than 2000ms", () => {
    vi.useFakeTimers();
    try {
      const start = new Date("2026-01-01T00:00:00Z").getTime();
      vi.setSystemTime(start);
      upsertSpeaker({ id: "s1", name: "Alice" });
      upsertSpeaker({ id: "s2", name: "Bob" });
      addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
      vi.setSystemTime(start + 2500);
      addOrUpdateUtterance(utter("u2", "Hi there", "s2", true));
      expect(getState().crossTalkSpeakers).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clear() resets crossTalkSpeakers", () => {
    upsertSpeaker({ id: "s1", name: "Alice" });
    upsertSpeaker({ id: "s2", name: "Bob" });
    addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
    addOrUpdateUtterance(utter("u2", "Hi there", "s2", true));
    expect(getState().crossTalkSpeakers).toHaveLength(2);
    clear();
    expect(getState().crossTalkSpeakers).toEqual([]);
  });

  it("resetStore() resets crossTalkSpeakers", () => {
    upsertSpeaker({ id: "s1", name: "Alice" });
    upsertSpeaker({ id: "s2", name: "Bob" });
    addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
    addOrUpdateUtterance(utter("u2", "Hi there", "s2", true));
    expect(getState().crossTalkSpeakers).toHaveLength(2);
    resetStore();
    expect(getState().crossTalkSpeakers).toEqual([]);
  });

  it("auto-clears crossTalkSpeakers after CROSSTALK_WINDOW_MS", () => {
    vi.useFakeTimers();
    try {
      const start = new Date("2026-01-01T00:00:00Z").getTime();
      vi.setSystemTime(start);
      upsertSpeaker({ id: "s1", name: "Alice" });
      upsertSpeaker({ id: "s2", name: "Bob" });
      addOrUpdateUtterance(utter("u1", "Hello", "s1", true));
      addOrUpdateUtterance(utter("u2", "Hi there", "s2", true));
      expect(getState().crossTalkSpeakers).toEqual(["Alice", "Bob"]);

      vi.advanceTimersByTime(CROSSTALK_WINDOW_MS + 100);
      expect(getState().crossTalkSpeakers).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("transient updates and utterance cap", () => {
  it("updateAudioLevel does not write to localStorage", () => {
    const setItem = vi.fn();
    const mockLocalStorage = {
      getItem: () => null,
      setItem,
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    };
    const prevStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = mockLocalStorage as unknown as Storage;
    try {
      updateAudioLevel({ left: 40, right: 15, activeSpeakerId: "s1" });
      updateAudioLevel({ left: 80, right: 10, activeSpeakerId: "s2" });
      expect(setItem).not.toHaveBeenCalled();
    } finally {
      if (prevStorage !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevStorage;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it("caps in-memory utterances at 2000", () => {
    for (let i = 0; i < 2005; i++) {
      addOrUpdateUtterance(utter(`cap-${i}`, `Line ${i}`, "s1", true));
    }
    const all = getState().utterances;
    expect(all).toHaveLength(2000);
    expect(all[0]?.id).toBe("cap-5");
    expect(all[1999]?.id).toBe("cap-2004");
  });
});

describe("customVocabulary in addOrUpdateUtterance", () => {
  it("applies phonetic replacements and hotword casing and matches alert words on corrected text", () => {
    setCustomVocabulary("pie tha goras -> Pythagoras, wifi -> WiFi, Mr. Smith");
    setAlertWords("Pythagoras");
    addOrUpdateUtterance(utter("vocab-1", "ask mr. smith about pie tha goras and wifi", "s1", true));
    expect(getState().utterances[0]?.text).toBe("ask Mr. Smith about Pythagoras and WiFi");
    expect(getState().lastAlertMatch?.word).toBe("Pythagoras");
  });
});

describe("sessionOnlyKeys", () => {
  function createStorage(): Storage {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        data.set(k, v);
      },
      removeItem: (k: string) => {
        data.delete(k);
      },
      clear: () => {
        data.clear();
      },
      key: (i: number) => Array.from(data.keys())[i] ?? null,
      get length() {
        return data.size;
      },
    };
  }

  it("strips keys from localStorage, keeps them in sessionStorage, and restores on loadSettings", () => {
    const local = createStorage();
    const session = createStorage();
    const prevLocal = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    const prevSession = (globalThis as unknown as { sessionStorage?: Storage }).sessionStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = local;
    (globalThis as unknown as { sessionStorage: Storage }).sessionStorage = session;

    try {
      expect(getState().settings.sessionOnlyKeys).toBe(false);
      setApiKey("gem-secret");
      setDeepgramKey("dg-secret");
      expect(JSON.parse(local.getItem(SETTINGS_KEY) || "{}")).toMatchObject({
        apiKey: "gem-secret",
        deepgramKey: "dg-secret",
        sessionOnlyKeys: false,
      });

      setSessionOnlyKeys(true);
      expect(JSON.parse(local.getItem(SETTINGS_KEY) || "{}")).toMatchObject({
        apiKey: "",
        deepgramKey: "",
        sessionOnlyKeys: true,
      });
      expect(JSON.parse(session.getItem(SESSION_KEYS_STORAGE_KEY) || "{}")).toEqual({
        apiKey: "gem-secret",
        deepgramKey: "dg-secret",
      });

      const reloaded = loadSettings();
      expect(reloaded.sessionOnlyKeys).toBe(true);
      expect(reloaded.apiKey).toBe("gem-secret");
      expect(reloaded.deepgramKey).toBe("dg-secret");

      setSessionOnlyKeys(false);
      expect(JSON.parse(local.getItem(SETTINGS_KEY) || "{}")).toMatchObject({
        apiKey: "gem-secret",
        deepgramKey: "dg-secret",
        sessionOnlyKeys: false,
      });
      expect(session.getItem(SESSION_KEYS_STORAGE_KEY)).toBeNull();
    } finally {
      if (prevLocal !== undefined) {
        (globalThis as unknown as { localStorage: Storage }).localStorage = prevLocal;
      } else {
        delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
      }
      if (prevSession !== undefined) {
        (globalThis as unknown as { sessionStorage: Storage }).sessionStorage = prevSession;
      } else {
        delete (globalThis as unknown as { sessionStorage?: Storage }).sessionStorage;
      }
    }
  });
});

describe("loadSession", () => {
  it("replaces speakers and utterances with valid final copies and resets transient speaker state", () => {
    upsertSpeaker({ id: "old1", name: "Old" });
    upsertSpeaker({ id: "old2", name: "Old 2" });
    addOrUpdateUtterance(utter("o1", "Old 1", "old1", true));
    addOrUpdateUtterance(utter("o2", "Old 2", "old2", true));
    setActiveManualSpeaker("old1");
    muteSpeaker("old1", true);

    const newSpeakers = [{ id: "t1", name: "Ms. Davis", color: "#4fc3f7", position: "across" as const }];
    const newUtterances = [
      utter("n1", "Open page 5.", "t1", true),
      utter("n2", "Interim draft", "t1", false),
    ];

    loadSession(newSpeakers, newUtterances);
    newSpeakers[0]!.name = "Mutated";
    newUtterances[0]!.text = "Mutated";

    const next = getState();
    expect(next.speakers).toEqual([{ id: "t1", name: "Ms. Davis", color: "#4fc3f7", position: "across" }]);
    expect(next.utterances).toEqual([utter("n1", "Open page 5.", "t1", true)]);
    expect(next.mutedSpeakerIds).toEqual([]);
    expect(next.activeManualSpeakerId).toBeNull();
    expect(next.crossTalkSpeakers).toEqual([]);
    expect(next.currentSpeakerId).toBe("t1");
  });
});
