import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendSignalMock = vi.fn();
vi.mock("../engines/multiDeviceSync", () => ({
  getHostSync: () => ({ sendSignal: sendSignalMock }),
}));

import { PING_SIGNALS, QUICK_REPLY_PRESETS, QuickReplyBar } from "./QuickReplyBar";

function findElement(node: any, predicate: (n: any) => boolean): any {
  if (!node) return null;
  if (predicate(node)) return node;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
  } else if (node.props?.children) {
    return findElement(node.props.children, predicate);
  }
  return null;
}

describe("QuickReplyBar", () => {
  beforeEach(() => {
    sendSignalMock.mockClear();
  });

  it("renders quick reply presets and ping connected phones signals", () => {
    const html = renderToStaticMarkup(<QuickReplyBar />);

    for (const preset of QUICK_REPLY_PRESETS) {
      expect(html).toContain(preset);
    }
    expect(html).toContain("📡 Ping Connected Phones");
    for (const signal of PING_SIGNALS) {
      expect(html).toContain(signal.label.replace(/'/g, "&#x27;"));
    }
  });

  it("wires ping signal buttons to getHostSync().sendSignal", () => {
    const origWindow = (globalThis as unknown as { window?: unknown }).window;
    (globalThis as unknown as { window: { setTimeout: typeof setTimeout } }).window = {
      setTimeout: vi.fn(() => 1) as unknown as typeof setTimeout,
    };

    try {
      let capturedTree: any = null;
      function Spy() {
        capturedTree = QuickReplyBar({});
        return null;
      }
      renderToStaticMarkup(<Spy />);

      for (const signal of PING_SIGNALS) {
        const btn = findElement(
          capturedTree,
          (n) => n?.type === "button" && n?.props?.className === "ping-phone-btn" && n?.props?.children === signal.label
        );
        expect(btn).not.toBeNull();
        btn.props.onClick();
        expect(sendSignalMock).toHaveBeenCalledWith(signal.kind, signal.text);
      }
      expect(sendSignalMock).toHaveBeenCalledTimes(PING_SIGNALS.length);
    } finally {
      if (origWindow !== undefined) {
        (globalThis as unknown as { window: unknown }).window = origWindow;
      } else {
        delete (globalThis as unknown as { window?: unknown }).window;
      }
    }
  });
});
