import { useEffect, useRef, useState } from "react";
import { MultiDeviceSync } from "../engines/multiDeviceSync";
import type { SeatingPosition } from "../types";
import { useWakeLock } from "./wakeLock";

export type MicMode = "latch" | "ptt" | "temp-mute";

const LANGUAGE_OPTIONS = [
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "en-CA", label: "English (Canada)" },
  { value: "es-ES", label: "Español (ES)" },
  { value: "fr-FR", label: "Français (FR)" },
  { value: "de-DE", label: "Deutsch (DE)" },
  { value: "pt-BR", label: "Português (BR)" },
  { value: "zh-CN", label: "中文 (简体)" },
  { value: "ja-JP", label: "日本語" },
] as const;

function getStored(key: string, fallback: string): string {
  try {
    if (typeof localStorage !== "undefined") {
      return localStorage.getItem(key) || fallback;
    }
  } catch {}
  return fallback;
}

function setStored(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
  } catch {}
}

function readUrlParam(key: string): string {
  if (typeof window === "undefined") return "";
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const searchParams = new URLSearchParams(window.location.search);
  return hashParams.get(key) || searchParams.get(key) || "";
}

function getOrCreateDeviceId(): string {
  const existing = getStored("alt.phone.deviceId", "");
  if (existing) return existing;
  let id = "";
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      id = `phone-${globalThis.crypto.randomUUID()}`;
    } else if (typeof globalThis.crypto?.getRandomValues === "function") {
      const arr = globalThis.crypto.getRandomValues(new Uint8Array(12));
      id = `phone-${Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("")}`;
    }
  } catch {}
  if (!id) {
    id = `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  setStored("alt.phone.deviceId", id);
  return id;
}

export function PhoneTransmitter(): React.JSX.Element {
  const [deviceId] = useState<string>(getOrCreateDeviceId);
  const [room, setRoom] = useState(() => readUrlParam("room") || getStored("alt.phone.room", ""));
  const [pin, setPin] = useState(() => readUrlParam("pin") || getStored("alt.phone.pin", ""));
  const [secret] = useState(() => readUrlParam("k") || getStored("alt.phone.secret", ""));
  const [language, setLanguage] = useState(() => getStored("alt.phone.lang", "en-US"));

  useEffect(() => {
    const urlRoom = readUrlParam("room");
    const urlPin = readUrlParam("pin");
    const urlSecret = readUrlParam("k");
    if (urlRoom) setStored("alt.phone.room", urlRoom);
    if (urlPin) setStored("alt.phone.pin", urlPin);
    if (urlSecret) setStored("alt.phone.secret", urlSecret);
    try {
      if (
        typeof window !== "undefined" &&
        (window.location.hash.includes("pin=") ||
          window.location.hash.includes("k=") ||
          window.location.search.includes("pin=") ||
          window.location.search.includes("k="))
      ) {
        const activeRoom = urlRoom || room;
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}#role=mic&room=${encodeURIComponent(activeRoom)}`
        );
      }
    } catch {}
  }, []);
  const [name, setName] = useState(() => getStored("alt.phone.name", "Family Member"));
  const [color, setColor] = useState(() => getStored("alt.phone.color", "#4fc3f7"));
  const [position, setPosition] = useState<SeatingPosition>(() => {
    const saved = getStored("alt.phone.position", "across");
    return saved === "left" || saved === "across" || saved === "right" || saved === "near" ? saved : "across";
  });
  const [audioLevel, setAudioLevel] = useState(0);
  const [micMode, setMicMode] = useState<MicMode>(() => {
    const saved = getStored("alt.phone.micMode", "latch");
    return saved === "ptt" || saved === "temp-mute" || saved === "latch" ? saved : "latch";
  });

  const [micActive, setMicActive] = useState(false);
  const [isTransmitting, setIsTransmitting] = useState(false);
  const [isKicked, setIsKicked] = useState(false);
  const [isHostMuted, setIsHostMuted] = useState(false);
  const [lastSpoken, setLastSpoken] = useState("");
  const [connectionStatus, setConnectionStatus] = useState("Connecting to tablet...");
  const [errorMessage, setErrorMessage] = useState("");
  const [incomingSignal, setIncomingSignal] = useState<{
    text: string;
    kind?: "repeat" | "slow-down" | "hold-on" | "chime-in";
    ts: number;
  } | null>(null);

  const syncRef = useRef<MultiDeviceSync | null>(null);
  const recRef = useRef<any>(null);
  const roomInputRef = useRef<HTMLInputElement | null>(null);
  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const isTransmittingRef = useRef(isTransmitting);
  const pinRef = useRef(pin);
  const micModeRef = useRef(micMode);
  const micActiveRef = useRef(micActive);
  const nameRef = useRef(name);
  const colorRef = useRef(color);
  const positionRef = useRef(position);
  const isHostMutedRef = useRef(isHostMuted);
  const mountedRef = useRef(false);

  useWakeLock(micActive);

  // Turn management: Maintain a single stable ID for active speaking turn
  const currentTurnIdRef = useRef<string | null>(null);
  const turnStartMsRef = useRef<number>(Date.now());
  const lastSpokenTextRef = useRef<string>("");
  const vuDecayIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearVuDecay = () => {
    if (vuDecayIntervalRef.current !== null) {
      clearInterval(vuDecayIntervalRef.current);
      vuDecayIntervalRef.current = null;
    }
  };

  const startVuDecay = () => {
    clearVuDecay();
    vuDecayIntervalRef.current = setInterval(() => {
      setAudioLevel((prev) => {
        if (!micActiveRef.current || !isTransmittingRef.current || isHostMutedRef.current) {
          clearVuDecay();
          return 0;
        }
        if (prev <= 12) {
          clearVuDecay();
          return 12;
        }
        return Math.max(12, prev - 10);
      });
    }, 80);
  };

  useEffect(() => {
    positionRef.current = position;
  }, [position]);

  // Keep VU meter synchronized with mic/transmitting/mute state without opening a competing getUserMedia stream
  useEffect(() => {
    if (!micActive || !isTransmitting || isHostMuted) {
      clearVuDecay();
      setAudioLevel(0);
      return;
    }
    setAudioLevel((prev) => (prev < 12 ? 12 : prev));
  }, [micActive, isTransmitting, isHostMuted]);

  useEffect(() => {
    return () => clearVuDecay();
  }, []);

  useEffect(() => {
    isTransmittingRef.current = isTransmitting;
  }, [isTransmitting]);

  useEffect(() => {
    micActiveRef.current = micActive;
  }, [micActive]);

  useEffect(() => {
    nameRef.current = name;
  }, [name]);

  useEffect(() => {
    colorRef.current = color;
  }, [color]);

  useEffect(() => {
    isHostMutedRef.current = isHostMuted;
  }, [isHostMuted]);

  useEffect(() => {
    pinRef.current = pin;
    if (pin) setStored("alt.phone.pin", pin);
  }, [pin]);

  const finalizeActiveTurn = () => {
    if (currentTurnIdRef.current && lastSpokenTextRef.current) {
      const turnId = currentTurnIdRef.current;
      const text = lastSpokenTextRef.current;
      const now = Date.now();

      syncRef.current?.send({
        type: "utterance",
        senderId: deviceId,
        senderName: nameRef.current,
        senderColor: colorRef.current,
        senderPosition: positionRef.current,
        pin: pinRef.current,
        utterance: {
          id: turnId,
          text,
          startMs: turnStartMsRef.current,
          endMs: now,
          speakerId: deviceId,
          final: true,
        },
      });
    }
    currentTurnIdRef.current = null;
    lastSpokenTextRef.current = "";
  };

  useEffect(() => {
    micModeRef.current = micMode;
    setStored("alt.phone.micMode", micMode);
    // Adjust transmission default when mode changes
    if (micActive) {
      if (micMode === "ptt") {
        finalizeActiveTurn();
        setIsTransmitting(false);
      } else {
        setIsTransmitting(true);
      }
    }
  }, [micMode, micActive]);

  useEffect(() => {
    const trimmedRoom = room.trim();
    if (!trimmedRoom) {
      syncRef.current = null;
      setConnectionStatus("Waiting for Room Code...");
      return;
    }

    const activePin = pin.trim();
    const sync = new MultiDeviceSync(trimmedRoom, { isHost: false, pin: activePin, secret });
    syncRef.current = sync;

    sync.onStatus((status) => {
      setConnectionStatus(status);
    });

    sync.onMessage((msg) => {
      const expectedPin = pinRef.current.trim().toLowerCase();
      if (expectedPin && (msg.pin || "").trim().toLowerCase() !== expectedPin) {
        return;
      }

      const isTarget = msg.targetId === deviceId || msg.targetId === "all";

      if (msg.type === "signal") {
        if (typeof navigator !== "undefined" && "vibrate" in navigator) {
          try {
            navigator.vibrate([120, 60, 120]);
          } catch {}
        }
        setIncomingSignal({
          text: msg.signalText || "Attention requested",
          kind: msg.signalKind,
          ts: Date.now(),
        });
        return;
      }

      if (msg.type === "kick" && isTarget) {
        stopMicRef.current();
        setIsKicked(true);
      } else if (msg.type === "mute" && isTarget) {
        finalizeActiveTurn();
        setIsHostMuted(true);
        setIsTransmitting(false);
      } else if (msg.type === "unmute" && isTarget) {
        setIsHostMuted(false);
        if (micActiveRef.current) {
          setIsTransmitting(true);
        }
      }
    });

    sync.send({
      type: "join",
      senderId: deviceId,
      senderName: nameRef.current,
      senderColor: colorRef.current,
      senderPosition: positionRef.current,
      pin: activePin,
    });

    return () => {
      finalizeActiveTurn();
      sync.send({
        type: "leave",
        senderId: deviceId,
        senderName: nameRef.current,
        senderPosition: positionRef.current,
        pin: activePin,
      });
      sync.destroy();
    };
  }, [room, pin, secret]);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      syncRef.current?.send({
        type: "join",
        senderId: deviceId,
        senderName: nameRef.current,
        senderColor: colorRef.current,
        senderPosition: positionRef.current,
        pin: pinRef.current.trim(),
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [name, color, deviceId]);

  // Auto-clear an incoming tablet signal after 8s
  useEffect(() => {
    if (!incomingSignal) return;
    const timer = setTimeout(() => setIncomingSignal(null), 8000);
    return () => clearTimeout(timer);
  }, [incomingSignal]);

  const vibrate = (pattern: number | number[]) => {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(pattern);
      } catch {}
    }
  };

  const ensurePin = (): string | null => {
    if (!room.trim()) {
      setErrorMessage("Room Code is required. Scan the QR code on the host tablet or enter it below.");
      roomInputRef.current?.focus();
      return null;
    }
    const currentPin = pin.trim();
    if (!currentPin) {
      setErrorMessage("Room PIN is required to connect to the table display. Enter the 4-digit PIN below.");
      pinInputRef.current?.focus();
      return null;
    }
    setErrorMessage("");
    return currentPin;
  };

  const startMic = () => {
    setIsKicked(false);
    const activePin = ensurePin();
    if (!activePin) return;

    const SpeechRecClass = window.SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecClass) {
      setErrorMessage("Speech recognition is not supported in this mobile browser. Please use Chrome or Safari.");
      return;
    }

    try {
      const rec = new SpeechRecClass();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = language;

      rec.onstart = () => {
        setMicActive(true);
        if (micModeRef.current === "ptt" || isHostMutedRef.current) {
          setIsTransmitting(false);
          clearVuDecay();
          setAudioLevel(0);
        } else {
          setIsTransmitting(true);
          setAudioLevel((prev) => (prev < 12 ? 12 : prev));
        }
        vibrate(60);
      };

      rec.onaudiostart = () => {
        if (!micActiveRef.current || !isTransmittingRef.current || isHostMutedRef.current) {
          clearVuDecay();
          setAudioLevel(0);
          return;
        }
        clearVuDecay();
        setAudioLevel((prev) => (prev < 12 ? 12 : prev));
      };

      rec.onspeechstart = () => {
        if (!micActiveRef.current || !isTransmittingRef.current || isHostMutedRef.current) {
          clearVuDecay();
          setAudioLevel(0);
          return;
        }
        clearVuDecay();
        setAudioLevel(78);
      };

      rec.onspeechend = () => {
        if (!micActiveRef.current || !isTransmittingRef.current || isHostMutedRef.current) {
          clearVuDecay();
          setAudioLevel(0);
          return;
        }
        startVuDecay();
      };

      rec.onresult = (e: any) => {
        let interim = "";
        let finalSegment = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0]?.transcript || "";
          if (e.results[i].isFinal) {
            finalSegment += t;
          } else {
            interim += t;
          }
        }

        const text = (finalSegment || interim).trim();
        if (text) {
          setLastSpoken(text);
          lastSpokenTextRef.current = text;

          // Only transmit to host if mic is unmuted and not host-muted!
          if (isTransmittingRef.current && !isHostMutedRef.current) {
            clearVuDecay();
            setAudioLevel(Math.min(90, 65 + Math.min(25, text.length)));
            startVuDecay();

            if (!currentTurnIdRef.current) {
              turnStartMsRef.current = Date.now();
              currentTurnIdRef.current = `phone-${deviceId}-${turnStartMsRef.current}`;
            }
            const turnId = currentTurnIdRef.current;
            const now = Date.now();
            const isFinal = Boolean(finalSegment);

            syncRef.current?.send({
              type: "utterance",
              senderId: deviceId,
              senderName: nameRef.current,
              senderColor: colorRef.current,
              senderPosition: positionRef.current,
              pin: pinRef.current,
              utterance: {
                id: turnId,
                text,
                startMs: turnStartMsRef.current,
                endMs: now,
                speakerId: deviceId,
                final: isFinal,
              },
            });

            if (isFinal) {
              currentTurnIdRef.current = null;
              lastSpokenTextRef.current = "";
            }
          }
        }
      };

      rec.onerror = (e: any) => {
        if (e.error !== "no-speech") {
          setErrorMessage("Mic status: " + e.error);
        }
      };

      rec.onend = () => {
        if (recRef.current) {
          try {
            rec.start();
          } catch {}
        } else {
          clearVuDecay();
          setAudioLevel(0);
          finalizeActiveTurn();
          setMicActive(false);
          setIsTransmitting(false);
        }
      };

      rec.start();
      recRef.current = rec;
      setMicActive(true);
    } catch (err) {
      setErrorMessage("Microphone error: " + (err instanceof Error ? err.message : String(err)));
    }
  };

  const stopMic = () => {
    clearVuDecay();
    setAudioLevel(0);
    finalizeActiveTurn();
    setMicActive(false);
    setIsTransmitting(false);
    if (recRef.current) {
      try {
        recRef.current.stop();
      } catch {}
      recRef.current = null;
    }
    vibrate(40);
  };

  const stopMicRef = useRef(stopMic);
  stopMicRef.current = stopMic;

  const handlePositionChange = (newPos: SeatingPosition) => {
    setPosition(newPos);
    positionRef.current = newPos;
    setStored("alt.phone.position", newPos);
    vibrate(30);
    syncRef.current?.send({
      type: "join",
      senderId: deviceId,
      senderName: nameRef.current,
      senderColor: colorRef.current,
      senderPosition: newPos,
      pin: pinRef.current.trim(),
    });
  };

  const handleReconnect = () => {
    setIsKicked(false);
    setIsHostMuted(false);
    syncRef.current?.send({
      type: "join",
      senderId: deviceId,
      senderName: nameRef.current,
      senderColor: colorRef.current,
      senderPosition: positionRef.current,
      pin: pinRef.current.trim(),
    });
    startMic();
  };

  // Dedicated button interactions depending on MicMode
  const handleLatchToggle = () => {
    if (isHostMuted) {
      vibrate(40);
      return;
    }
    if (isTransmitting) {
      finalizeActiveTurn();
      setIsTransmitting(false);
      vibrate(40);
    } else {
      setIsTransmitting(true);
      vibrate(40);
    }
  };

  const handlePttDown = (e: React.PointerEvent) => {
    if (isHostMuted) {
      vibrate(40);
      return;
    }
    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
    setIsTransmitting(true);
    vibrate(40);
  };

  const handlePttUp = (e: React.PointerEvent) => {
    try {
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}
    finalizeActiveTurn();
    setIsTransmitting(false);
    vibrate(20);
  };

  const handleTempMuteDown = (e: React.PointerEvent) => {
    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
    finalizeActiveTurn();
    setIsTransmitting(false);
    vibrate(40);
  };

  const handleTempMuteUp = (e: React.PointerEvent) => {
    try {
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}
    if (!isHostMuted) {
      setIsTransmitting(true);
    }
    vibrate(20);
  };

  const handleNameChange = (newName: string) => {
    setName(newName);
    setStored("alt.phone.name", newName);
  };

  const handleColorChange = (newColor: string) => {
    setColor(newColor);
    setStored("alt.phone.color", newColor);
  };

  const handleRoomChange = (newRoom: string) => {
    setRoom(newRoom);
    setStored("alt.phone.room", newRoom);
  };

  const handlePinChange = (newPin: string) => {
    setPin(newPin);
    pinRef.current = newPin;
    setStored("alt.phone.pin", newPin);
  };

  const handleLanguageChange = (newLang: string) => {
    setLanguage(newLang);
    setStored("alt.phone.lang", newLang);
  };

  return (
    <div className="phone-transmitter" style={{ padding: "20px", maxWidth: "600px", margin: "0 auto", color: "var(--fg, #ffffff)" }}>
      <header className="phone-head" style={{ borderBottom: "1px solid var(--border, #333)", paddingBottom: "12px", marginBottom: "16px" }}>
        <h1 style={{ fontSize: "26px", margin: "0 0 6px 0" }}>Table Microphone</h1>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", fontSize: "16px", color: "var(--muted, #aaa)" }}>
          <div>Room: <strong style={{ color: "var(--fg, #fff)" }}>{room || "(not set)"}</strong></div>
          <div>PIN: <strong style={{ color: "var(--fg, #fff)", fontFamily: "monospace" }}>{pin || "(none)"}</strong></div>
        </div>
        <div style={{ marginTop: "6px", fontSize: "14px", color: connectionStatus.includes("Connected") ? "#4caf50" : "#ff9800" }}>
          ● {connectionStatus}
        </div>
      </header>

      {!room.trim() && (
        <div
          role="status"
          style={{
            background: "#1a237e",
            color: "#ffffff",
            padding: "14px 16px",
            borderRadius: "12px",
            marginBottom: "16px",
            textAlign: "center",
            fontWeight: "bold",
            fontSize: "16px",
            border: "1px solid #5c6bc0",
          }}
        >
          Scan QR code on the host tablet to join, or enter the Room Code and PIN below.
        </div>
      )}

      {/* Tablet signal banner (two-way table signals) */}
      {incomingSignal && (
        <div className="phone-signal-banner" role="alert">
          <span className="phone-signal-text">
            📡 Tablet: {incomingSignal.text}
          </span>
          <button
            type="button"
            className="phone-signal-dismiss"
            onClick={() => setIncomingSignal(null)}
            aria-label="Dismiss tablet signal"
          >
            ✕
          </button>
        </div>
      )}

      {/* Disconnected / Kicked Banner */}
      {isKicked && (
        <div
          role="alert"
          style={{
            background: "#b71c1c",
            color: "#ffffff",
            padding: "16px",
            borderRadius: "12px",
            marginBottom: "16px",
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            alignItems: "center",
            textAlign: "center",
            fontWeight: "bold",
            fontSize: "18px",
          }}
        >
          <span>⚠️ Disconnected from table by host</span>
          <button
            type="button"
            onClick={handleReconnect}
            style={{
              background: "#ffffff",
              color: "#b71c1c",
              padding: "10px 24px",
              fontSize: "16px",
              fontWeight: "bold",
              borderRadius: "8px",
              border: "none",
              cursor: "pointer",
            }}
          >
            Reconnect
          </button>
        </div>
      )}

      {/* Host Muted Banner */}
      {isHostMuted && (
        <div
          role="alert"
          style={{
            background: "#e65100",
            color: "#ffffff",
            padding: "12px 16px",
            borderRadius: "12px",
            marginBottom: "16px",
            textAlign: "center",
            fontWeight: "bold",
            fontSize: "16px",
          }}
        >
          🔇 Muted by table host
        </div>
      )}

      {/* 1-Tap Seating Position Selector */}
      <div className="seating-picker-container" style={{ margin: "16px 0" }}>
        <div style={{ fontSize: "16px", fontWeight: "bold", marginBottom: "8px" }}>
          Your Seating Position (relative to tablet):
        </div>
        <div
          className="seating-picker"
          role="radiogroup"
          aria-label="Your Seating Position (relative to tablet)"
        >
          {(
            [
              { id: "left", label: "← Left" },
              { id: "across", label: "↑ Across" },
              { id: "right", label: "→ Right" },
              { id: "near", label: "↓ Near" },
            ] as const
          ).map((opt) => {
            const active = position === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`seating-btn ${active ? "active" : ""}`}
                onClick={() => handlePositionChange(opt.id)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mic Mode Selector */}
      <div style={{ margin: "16px 0" }}>
        <div style={{ fontSize: "16px", fontWeight: "bold", marginBottom: "8px" }}>Microphone Control Mode:</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" }}>
          <button
            type="button"
            className={`radar-pill ${micMode === "latch" ? "active" : ""}`}
            onClick={() => setMicMode("latch")}
            style={{
              padding: "10px 4px",
              fontSize: "14px",
              fontWeight: "bold",
              borderRadius: "10px",
              border: micMode === "latch" ? "2px solid #fff" : "1px solid #444",
              background: micMode === "latch" ? "#333" : "#111",
              color: "#fff",
              cursor: "pointer",
            }}
          >
            🔒 Mute Latch<br /><span style={{ fontSize: "11px", opacity: 0.8 }}>(Tap toggle)</span>
          </button>
          <button
            type="button"
            className={`radar-pill ${micMode === "ptt" ? "active" : ""}`}
            onClick={() => setMicMode("ptt")}
            style={{
              padding: "10px 4px",
              fontSize: "14px",
              fontWeight: "bold",
              borderRadius: "10px",
              border: micMode === "ptt" ? "2px solid #fff" : "1px solid #444",
              background: micMode === "ptt" ? "#333" : "#111",
              color: "#fff",
              cursor: "pointer",
            }}
          >
            🎙️ Push-to-Talk<br /><span style={{ fontSize: "11px", opacity: 0.8 }}>(Hold to talk)</span>
          </button>
          <button
            type="button"
            className={`radar-pill ${micMode === "temp-mute" ? "active" : ""}`}
            onClick={() => setMicMode("temp-mute")}
            style={{
              padding: "10px 4px",
              fontSize: "14px",
              fontWeight: "bold",
              borderRadius: "10px",
              border: micMode === "temp-mute" ? "2px solid #fff" : "1px solid #444",
              background: micMode === "temp-mute" ? "#333" : "#111",
              color: "#fff",
              cursor: "pointer",
            }}
          >
            😷 Temp Mute<br /><span style={{ fontSize: "11px", opacity: 0.8 }}>(Cough button)</span>
          </button>
        </div>
      </div>

      {/* Main Big Mic Control Button */}
      <div style={{ textAlign: "center", margin: "24px 0" }}>
        {/* Live Audio VU Meter */}
        {micActive && (
          <div
            className="phone-vu-meter"
            role="meter"
            aria-valuenow={!isTransmitting || isHostMuted ? 0 : audioLevel}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Microphone Audio Level"
          >
            <div className="phone-vu-header">
              <span className={`phone-vu-label ${isTransmitting && !isHostMuted && audioLevel > 15 ? "active" : ""}`}>
                {!isTransmitting || isHostMuted
                  ? "🔇 Muted / Standby"
                  : audioLevel > 15
                    ? "🔊 Hearing Speech!"
                    : "🎙️ Listening & Ready"}
              </span>
              <span className="phone-vu-value">{!isTransmitting || isHostMuted ? 0 : audioLevel}%</span>
            </div>
            <div className="phone-vu-track">
              <div
                className={`phone-vu-bar ${isTransmitting && !isHostMuted && audioLevel > 15 ? "phone-vu-live" : ""}`}
                style={{ width: `${!isTransmitting || isHostMuted ? 0 : Math.max(4, audioLevel)}%` }}
              />
            </div>
          </div>
        )}

        {!micActive ? (
          <button
            type="button"
            onClick={startMic}
            style={{
              width: "100%",
              minHeight: "120px",
              fontSize: "24px",
              fontWeight: "bold",
              borderRadius: "20px",
              backgroundColor: "#222",
              color: "#fff",
              border: "3px solid #555",
              cursor: "pointer",
              userSelect: "none",
              touchAction: "manipulation",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
            }}
          >
            <span>🎙️ START MICROPHONE</span>
            <span style={{ fontSize: "14px", fontWeight: "normal", opacity: 0.8 }}>
              Tap to enable mic access
            </span>
          </button>
        ) : micMode === "latch" ? (
          <button
            type="button"
            onClick={handleLatchToggle}
            style={{
              width: "100%",
              minHeight: "130px",
              fontSize: "24px",
              fontWeight: "bold",
              borderRadius: "20px",
              backgroundColor: isTransmitting ? "#ff3b30" : "#2c2c2e",
              color: isTransmitting ? "#ffffff" : "#8e8e93",
              border: isTransmitting ? "4px solid #ffffff" : "3px solid #555",
              cursor: "pointer",
              boxShadow: isTransmitting ? "0 0 30px rgba(255, 59, 48, 0.8)" : "none",
              userSelect: "none",
              touchAction: "manipulation",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              transition: "all 0.1s ease-in-out",
            }}
          >
            <span>{isTransmitting ? "🔴 LIVE — TAP TO MUTE" : "⚪ MUTED — TAP TO SPEAK"}</span>
            <span style={{ fontSize: "14px", fontWeight: "normal" }}>
              {isTransmitting ? "Your speech is live on the table screen" : "Mic is muted. Tap to go live"}
            </span>
          </button>
        ) : micMode === "ptt" ? (
          <button
            type="button"
            onPointerDown={handlePttDown}
            onPointerUp={handlePttUp}
            onPointerCancel={handlePttUp}
            style={{
              width: "100%",
              minHeight: "130px",
              fontSize: "24px",
              fontWeight: "bold",
              borderRadius: "20px",
              backgroundColor: isTransmitting ? "#ff3b30" : "#2c2c2e",
              color: isTransmitting ? "#ffffff" : "#8e8e93",
              border: isTransmitting ? "4px solid #ffffff" : "3px solid #555",
              cursor: "pointer",
              boxShadow: isTransmitting ? "0 0 30px rgba(255, 59, 48, 0.8)" : "none",
              userSelect: "none",
              touchAction: "none",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              transition: "all 0.1s ease-in-out",
            }}
          >
            <span>{isTransmitting ? "🔴 TRANSMITTING..." : "🎙️ HOLD TO TALK"}</span>
            <span style={{ fontSize: "14px", fontWeight: "normal" }}>
              {isTransmitting ? "Release to mute" : "Press and hold button while speaking"}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onPointerDown={handleTempMuteDown}
            onPointerUp={handleTempMuteUp}
            onPointerCancel={handleTempMuteUp}
            style={{
              width: "100%",
              minHeight: "130px",
              fontSize: "24px",
              fontWeight: "bold",
              borderRadius: "20px",
              backgroundColor: isTransmitting ? "#ff3b30" : "#2c2c2e",
              color: isTransmitting ? "#ffffff" : "#8e8e93",
              border: isTransmitting ? "4px solid #ffffff" : "3px solid #555",
              cursor: "pointer",
              boxShadow: isTransmitting ? "0 0 30px rgba(255, 59, 48, 0.8)" : "none",
              userSelect: "none",
              touchAction: "none",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              transition: "all 0.1s ease-in-out",
            }}
          >
            <span>{isTransmitting ? "🔴 LIVE TRANSMITTING" : "🔇 MUTED (COUGHING)"}</span>
            <span style={{ fontSize: "14px", fontWeight: "normal" }}>
              {isTransmitting ? "Press and hold to temporarily mute (cough button)" : "Release to resume transmitting"}
            </span>
          </button>
        )}

        {micActive && (
          <button
            type="button"
            onClick={stopMic}
            style={{
              marginTop: "12px",
              padding: "8px 16px",
              fontSize: "14px",
              borderRadius: "8px",
              backgroundColor: "transparent",
              color: "var(--muted, #aaa)",
              border: "1px solid #444",
              cursor: "pointer",
            }}
          >
            ⏹ Turn Off Microphone
          </button>
        )}

        {errorMessage && (
          <p
            role="alert"
            style={{
              marginTop: "12px",
              padding: "12px 14px",
              borderRadius: "10px",
              background: "#b71c1c",
              color: "#ffffff",
              fontSize: "16px",
              fontWeight: "bold",
            }}
          >
            ⚠️ {errorMessage}
          </p>
        )}
      </div>

      {lastSpoken && (
        <div
          style={{
            border: "1px solid var(--border, #333)",
            borderRadius: "12px",
            padding: "14px",
            background: "var(--panel, #181818)",
            margin: "18px 0",
          }}
        >
          <div style={{ fontSize: "14px", color: "var(--muted, #aaa)", marginBottom: "4px" }}>
            {isTransmitting ? "Transmitted to table:" : "Heard locally (MUTED):"}
          </div>
          <div style={{ fontSize: "20px", fontWeight: "bold", color: isTransmitting ? color : "#888" }}>
            "{lastSpoken}"
          </div>
        </div>
      )}

      {/* Speaker Identity Form */}
      <div className="phone-form" style={{ margin: "24px 0", display: "flex", flexDirection: "column", gap: "16px", background: "#111", padding: "16px", borderRadius: "12px", border: "1px solid #333" }}>
        <h2 style={{ fontSize: "18px", margin: "0 0 4px 0" }}>Speaker Details</h2>

        <label style={{ fontSize: "16px", fontWeight: "bold", display: "flex", flexDirection: "column", gap: "6px" }}>
          Your Name:
          <input
            type="text"
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
            style={{ fontSize: "18px", padding: "8px", borderRadius: "6px", border: "1px solid #555", background: "#222", color: "#fff" }}
          />
        </label>

        <label style={{ fontSize: "16px", fontWeight: "bold", display: "flex", alignItems: "center", gap: "12px" }}>
          Avatar Color Tag:
          <input
            type="color"
            value={color}
            onChange={(e) => handleColorChange(e.target.value)}
            style={{ width: "50px", height: "40px", cursor: "pointer", border: "none", background: "none" }}
          />
        </label>

        <label style={{ fontSize: "16px", fontWeight: "bold", display: "flex", flexDirection: "column", gap: "6px" }}>
          Speech Language:
          <select
            value={language}
            onChange={(e) => handleLanguageChange(e.target.value)}
            style={{ fontSize: "18px", padding: "8px", borderRadius: "6px", border: "1px solid #555", background: "#222", color: "#fff" }}
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label style={{ fontSize: "16px", fontWeight: "bold", display: "flex", flexDirection: "column", gap: "6px" }}>
          Room Code:
          <input
            ref={roomInputRef}
            type="text"
            value={room}
            placeholder="e.g. TABLE-H7K2M9"
            onChange={(e) => handleRoomChange(e.target.value)}
            style={{ fontSize: "18px", padding: "8px", borderRadius: "6px", border: "1px solid #555", background: "#222", color: "#fff", fontFamily: "monospace" }}
          />
        </label>

        <label style={{ fontSize: "16px", fontWeight: "bold", display: "flex", flexDirection: "column", gap: "6px" }}>
          Room PIN (Passcode):
          <input
            ref={pinInputRef}
            type="text"
            value={pin}
            maxLength={6}
            placeholder="e.g. 1234"
            onChange={(e) => handlePinChange(e.target.value)}
            style={{ fontSize: "18px", padding: "8px", borderRadius: "6px", border: "1px solid #555", background: "#222", color: "#fff", fontFamily: "monospace" }}
          />
        </label>
      </div>

      <footer style={{ marginTop: "32px", textAlign: "center", fontSize: "15px", color: "var(--muted, #aaa)" }}>
        <a href="./" style={{ color: "var(--fg, #fff)", textDecoration: "underline" }}>
          Open Host Screen (iPad / Desktop)
        </a>
      </footer>
    </div>
  );
}
