import { afterEach, expect, it, vi } from "vitest";
import { useLiveMarkdown } from "./live";
import { followMarkdownPreview, followMarkdownSource } from "./splitScroll";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useLiveMarkdown.setState({}, true);
});

it("retargets one animation, settles exactly, and yields to manual scrolling", () => {
  const root = document.createElement("div");
  Object.defineProperties(root, { scrollHeight: { value: 900 }, clientHeight: { value: 100 } });
  let callback: FrameRequestCallback | undefined;
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const schedule = vi.fn((cb: FrameRequestCallback) => {
    callback = cb;
    return 1;
  });
  vi.stubGlobal("requestAnimationFrame", schedule);
  vi.stubGlobal("cancelAnimationFrame", () => {
    callback = undefined;
  });
  const tick = (dt: number) => {
    const cb = callback;
    callback = undefined;
    now += dt;
    cb?.(now);
  };
  const move = (topLine: number, sourceAtEnd = false, navigate = false) =>
    useLiveMarkdown.setState((s) => ({
      doc: {
        ...s.doc!,
        topLine,
        sourceAtEnd,
        scrollSeq: (s.doc?.scrollSeq ?? 0) + 1,
        caretSeq: (s.doc?.caretSeq ?? 0) + Number(navigate),
      },
    }));
  const follow = followMarkdownSource("doc", root, (line) => line * 10);
  try {
    move(10);
    move(40);
    expect(schedule).toHaveBeenCalledTimes(1);
    tick(40);
    expect(root.scrollTop).toBeCloseTo(400 * (1 - Math.exp(-1)));
    move(50, true);
    for (let i = 0; i < 10; i++) tick(40);
    expect(root.scrollTop).toBe(800);
    expect(callback).toBeUndefined();
    move(5);
    tick(16);
    root.scrollTop = 350;
    tick(16);
    expect(root.scrollTop).toBe(350);
    expect(callback).toBeUndefined();
    move(20);
    root.dispatchEvent(new Event("wheel"));
    expect(callback).toBeUndefined();

    follow.pause();
    move(30);
    expect(callback).toBeUndefined();
    follow.resume();
    expect(root.scrollTop).toBe(350);
    follow.pause();
    move(15, false, true);
    expect(root.scrollTop).toBe(350);
    follow.resume();
    expect(root.scrollTop).toBe(150);
  } finally {
    follow.dispose();
  }
});

/** A frame scheduler driven by hand, shared by the two directions' tests. */
function frames() {
  let callback: FrameRequestCallback | undefined;
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    callback = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    callback = undefined;
  });
  return {
    pending: () => callback !== undefined,
    tick(dt = 16) {
      const cb = callback;
      callback = undefined;
      now += dt;
      cb?.(now);
    },
    advance(dt: number) {
      now += dt;
    },
  };
}

it("does not follow a source position the preview pushed into the editor", () => {
  const root = document.createElement("div");
  Object.defineProperties(root, { scrollHeight: { value: 900 }, clientHeight: { value: 100 } });
  const clock = frames();
  let suppressed = true;
  const follow = followMarkdownSource(
    "doc",
    root,
    (line) => line * 10,
    () => suppressed,
  );
  const move = (topLine: number) =>
    useLiveMarkdown.setState((s) => ({
      doc: { ...s.doc!, topLine, scrollSeq: (s.doc?.scrollSeq ?? 0) + 1 },
    }));
  try {
    move(30);
    expect(clock.pending()).toBe(false);
    expect(root.scrollTop).toBe(0);
    suppressed = false;
    move(40);
    expect(clock.pending()).toBe(true);
    clock.tick(48);
    clock.tick(48);
    expect(root.scrollTop).toBeGreaterThan(0);
  } finally {
    follow.dispose();
  }
});

it("reveals the source line at the top of the preview once per line", () => {
  const root = document.createElement("div");
  const clock = frames();
  let line = 4.7;
  let driven = false;
  const reveal = vi.fn();
  const reverse = followMarkdownPreview(
    root,
    () => line,
    reveal,
    () => ({ driven: () => driven }),
  );
  try {
    root.dispatchEvent(new Event("scroll"));
    root.dispatchEvent(new Event("scroll"));
    expect(clock.pending()).toBe(true);
    clock.tick();
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(reveal).toHaveBeenCalledWith(4);

    // A second scroll inside the same line costs nothing.
    root.dispatchEvent(new Event("scroll"));
    clock.tick();
    expect(reveal).toHaveBeenCalledTimes(1);

    line = 9.2;
    root.dispatchEvent(new Event("scroll"));
    clock.tick();
    expect(reveal).toHaveBeenLastCalledWith(9);

    // The preview moving because the source pushed it is not the reader's scroll.
    driven = true;
    line = 20;
    root.dispatchEvent(new Event("scroll"));
    expect(clock.pending()).toBe(false);
    expect(reveal).toHaveBeenCalledTimes(2);
  } finally {
    reverse.dispose();
  }
});

it("reports when the preview was positioned from the source", () => {
  const root = document.createElement("div");
  Object.defineProperties(root, { scrollHeight: { value: 900 }, clientHeight: { value: 100 } });
  const clock = frames();
  const follow = followMarkdownSource("doc", root, (line) => line * 10);
  const move = (topLine: number) =>
    useLiveMarkdown.setState((s) => ({
      doc: { ...s.doc!, topLine, scrollSeq: (s.doc?.scrollSeq ?? 0) + 1 },
    }));
  try {
    expect(follow.driven()).toBe(false);
    move(25);
    expect(follow.driven()).toBe(true);
    // The animation writes the preview every frame, so it only calms down once it settles.
    for (let i = 0; i < 8; i++) clock.tick(48);
    clock.advance(120);
    expect(follow.driven()).toBe(false);
    follow.align();
    expect(follow.driven()).toBe(true);
    clock.advance(120);
    expect(follow.driven()).toBe(false);
  } finally {
    follow.dispose();
  }
});
