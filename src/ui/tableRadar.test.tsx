import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const stateOverrides: unknown[] = [];
let stateCallIndex = 0;

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => {
      const idx = stateCallIndex++;
      if (idx < stateOverrides.length) {
        return [stateOverrides[idx] as T, vi.fn()] as const;
      }
      return actual.useState(initial);
    },
  };
});

import { TableRadar } from "./TableRadar";
import { getState, resetStore, setMode, setShowTableRadar, upsertSpeaker } from "./store";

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

function captureTree(element: () => React.JSX.Element | null): any {
  let tree: any = null;
  function Spy() {
    stateCallIndex = 0;
    tree = element();
    return null;
  }
  renderToStaticMarkup(<Spy />);
  return tree;
}

describe("TableRadar", () => {
  beforeEach(() => {
    stateOverrides.length = 0;
    stateCallIndex = 0;
    resetStore();
    setMode("table");
    setShowTableRadar(true);
  });

  it("renders empty-state QR button and triggers onOpenQr", () => {
    const onOpenQr = vi.fn();
    stateCallIndex = 0;
    const html = renderToStaticMarkup(<TableRadar onOpenQr={onOpenQr} />);
    expect(html).toContain("Connect phone mics / + Add speaker");
    expect(html).toContain("No speakers connected. Tap to connect family phone mics via QR code");

    const tree = captureTree(() => TableRadar({ onOpenQr }));
    const qrBtn = findElement(tree, (n) => n?.type === "button" && n?.props?.className === "radar-pill radar-auto");
    expect(qrBtn).not.toBeNull();
    qrBtn.props.onClick();
    expect(onOpenQr).toHaveBeenCalledTimes(1);
  });

  it("renders speaker pills with direction arrows and handles mute and remove buttons", () => {
    upsertSpeaker({ id: "s1", name: "Mom", color: "#4fc3f7", position: "left" });
    upsertSpeaker({ id: "s2", name: "Dad", color: "#a5d6a7", position: "right" });

    stateCallIndex = 0;
    const html = renderToStaticMarkup(<TableRadar onOpenQr={() => {}} />);
    expect(html).toContain("Mom");
    expect(html).toContain("Dad");
    expect(html).toContain("← ");
    expect(html).toContain("→ ");
    expect(html).toContain('aria-label="Mute Mom"');
    expect(html).toContain('aria-label="Remove device Dad"');

    const tree = captureTree(() => TableRadar({ onOpenQr: () => {} }));
    const muteBtn = findElement(tree, (n) => n?.type === "button" && n?.props?.["aria-label"] === "Mute Mom");
    expect(muteBtn).not.toBeNull();
    muteBtn.props.onClick({ stopPropagation: vi.fn() });
    expect(getState().mutedSpeakerIds).toContain("s1");

    const removeBtn = findElement(tree, (n) => n?.type === "button" && n?.props?.["aria-label"] === "Remove device Dad");
    expect(removeBtn).not.toBeNull();
    removeBtn.props.onClick({ stopPropagation: vi.fn() });
    expect(getState().speakers.some((s) => s.id === "s2")).toBe(false);
  });

  it("renders inline rename form markup and submits renamed speaker", () => {
    upsertSpeaker({ id: "s1", name: "Mom", color: "#4fc3f7", position: "left" });
    stateOverrides.push("s1", "Grandma");

    stateCallIndex = 0;
    const html = renderToStaticMarkup(<TableRadar />);
    expect(html).toContain("radar-rename-pill");
    expect(html).toContain("radar-rename-input");
    expect(html).toContain('aria-label="Rename Mom"');
    expect(html).toContain('value="Grandma"');
    expect(html).toContain("Save");
    expect(html).toContain("Cancel");

    const tree = captureTree(() => TableRadar());
    const form = findElement(tree, (n) => n?.type === "form" && n?.props?.className === "radar-pill radar-rename-pill");
    expect(form).not.toBeNull();
    form.props.onSubmit({ preventDefault: vi.fn() });
    expect(getState().speakers.find((s) => s.id === "s1")?.name).toBe("Grandma");
  });
});
