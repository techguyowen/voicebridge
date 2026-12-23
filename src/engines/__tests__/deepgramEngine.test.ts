import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineEvents, EngineStatus, Utterance } from "../../types";

vi.mock("../audioCapture", () => ({
  startAudioCapture: vi.fn().mockResolvedValue({ stop: vi.fn().mockResolvedValue(undefined) }),
}));

import { startAudioCapture } from "../audioCapture";
import { DeepgramEngine } from "../deepgramEngine";

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState = MockWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  onclose: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn(() => {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  });

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }
}

describe("DeepgramEngine", () => {
  const origWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    vi.mocked(startAudioCapture).mockClear();
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.WebSocket = origWebSocket;
  });

  async function startEngine(options: { language?: string; keywords?: string[]; onTrackEnded?: () => void } = {}) {
    const utterances: Utterance[] = [];
    const statuses: EngineStatus[] = [];
    const events: EngineEvents = {
      onUtterance: (u) => utterances.push(u),
      onRelabel: vi.fn(),
      onStatus: (s) => statuses.push(s),
    };
    const engine = new DeepgramEngine({ apiKey: "dg-test-key", ...options });
    const startPromise = engine.start([{ kind: "mix" }], events);
    const ws = MockWebSocket.instances[0]!;
    ws.onopen?.();
    await startPromise;
    return { engine, ws, utterances, statuses };
  }

  it("includes default and custom language query parameters", async () => {
    const defaultSession = await startEngine();
    expect(new URL(defaultSession.ws.url).searchParams.get("language")).toBe("en-US");
    await defaultSession.engine.stop();

    MockWebSocket.instances = [];
    const customSession = await startEngine({ language: "es-ES" });
    expect(new URL(customSession.ws.url).searchParams.get("language")).toBe("es-ES");
    await customSession.engine.stop();
  });

  it("appends up to 20 trimmed alphanumeric, hyphen, or space keywords as query params", async () => {
    const keywords = [
      "  Pythagoras ",
      "Mr Smith",
      "co-op",
      "C++",
      "",
      "bad&word",
      ...Array.from({ length: 22 }, (_, i) => `term${i}`),
    ];
    const session = await startEngine({ keywords });
    const params = new URL(session.ws.url).searchParams.getAll("keywords");
    expect(params).toHaveLength(20);
    expect(params.slice(0, 3)).toEqual(["Pythagoras", "Mr Smith", "co-op"]);
    expect(params).not.toContain("C++");
    expect(params).not.toContain("bad&word");
    await session.engine.stop();
  });

  it("emits interim utterances and clears interim after final utterances", async () => {
    const { engine, ws, utterances } = await startEngine();

    ws.onmessage?.({
      data: JSON.stringify({
        is_final: false,
        channel: {
          alternatives: [{ transcript: "Hello wor", words: [{ word: "Hello", start: 0.1, end: 0.3, confidence: 0.9, speaker: 0 }] }],
        },
      }),
    });

    expect(utterances).toHaveLength(1);
    expect(utterances[0]).toMatchObject({ id: "dg-interim-live", text: "Hello wor", final: false, speakerId: "s1" });

    ws.onmessage?.({
      data: JSON.stringify({
        is_final: true,
        channel: {
          alternatives: [{ transcript: "Hello world.", words: [{ word: "Hello", start: 0.1, end: 0.5, confidence: 0.99, speaker: 0 }] }],
        },
      }),
    });

    expect(utterances).toHaveLength(3);
    expect(utterances[1]).toMatchObject({ text: "Hello world.", final: true, speakerId: "s1" });
    expect(utterances[2]).toMatchObject({ id: "dg-interim-live", text: "", final: false, speakerId: "s1" });

    await engine.stop();
  });

  it("attributes dominant speaker from words array", async () => {
    const { engine, ws, utterances } = await startEngine();

    ws.onmessage?.({
      data: JSON.stringify({
        is_final: true,
        channel: {
          alternatives: [
            {
              transcript: "Yes I agree",
              words: [
                { word: "Yes", start: 0, end: 0.2, confidence: 0.9, speaker: 0 },
                { word: "I", start: 0.2, end: 0.3, confidence: 0.9, speaker: 1 },
                { word: "agree", start: 0.3, end: 0.6, confidence: 0.9, speaker: 1 },
              ],
            },
          ],
        },
      }),
    });

    expect(utterances[0]?.speakerId).toBe("s2");
    await engine.stop();
  });

  it("passes onTrackEnded to startAudioCapture and clears reconnect timers on stop()", async () => {
    const onTrackEnded = vi.fn();
    const { engine, ws, statuses } = await startEngine({ onTrackEnded });

    expect(startAudioCapture).toHaveBeenCalledWith([{ kind: "mix" }], expect.any(Function), { onTrackEnded });

    ws.onclose?.();
    expect(statuses.some((s) => s.state === "reconnecting")).toBe(true);

    await engine.stop();
    vi.advanceTimersByTime(30000);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("stops reconnecting with exponential backoff after 5 attempts and emits error", async () => {
    const { engine, ws, statuses } = await startEngine();

    let currentWs = ws;
    for (let attempt = 0; attempt < 5; attempt++) {
      currentWs.onclose?.();
      const expectedDelay = Math.min(1000 * Math.pow(2, attempt), 10000);
      vi.advanceTimersByTime(expectedDelay - 1);
      expect(MockWebSocket.instances).toHaveLength(attempt + 1);
      vi.advanceTimersByTime(1);
      expect(MockWebSocket.instances).toHaveLength(attempt + 2);
      currentWs = MockWebSocket.instances[attempt + 1]!;
    }

    currentWs.onclose?.();
    expect(statuses[statuses.length - 1]).toMatchObject({ state: "error" });

    vi.advanceTimersByTime(30000);
    expect(MockWebSocket.instances).toHaveLength(6);

    await engine.stop();
  });
});
