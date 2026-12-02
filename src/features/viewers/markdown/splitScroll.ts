import { reducedMotion } from "@/platform/motion";
import { useLiveMarkdown } from "./live";

/** Keep one follower per split. A new editor position retargets the frame already in flight. */
export function followMarkdownSource(
  path: string,
  root: HTMLElement,
  offsetForLine: (line: number) => number,
  /** Skip a source-driven frame: the editor moved because the preview pushed it. */
  suppressed?: () => boolean,
) {
  let frame = 0;
  let lastTime = 0;
  let position = root.scrollTop;
  let applied = position;
  let paused = false;
  let navigated = false;
  /** When the preview was last positioned from here, so its scroll isn't read as the reader's. */
  let written = Number.NEGATIVE_INFINITY;
  const write = (top: number) => {
    written = performance.now();
    root.scrollTop = top;
  };
  const target = () => {
    const state = useLiveMarkdown.getState()[path];
    const max = Math.max(0, root.scrollHeight - root.clientHeight);
    return state?.sourceAtEnd ? max : Math.min(max, Math.max(0, offsetForLine(state?.topLine ?? 0)));
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const align = () => {
    if (paused) return;
    stop();
    write(target());
  };
  const step = (time: number) => {
    frame = 0;
    if (Math.abs(root.scrollTop - applied) > 1) return;
    const destination = target();
    const elapsed = Math.max(0, Math.min(time - lastTime, 100));
    lastTime = time;
    position += (destination - position) * -Math.expm1(-elapsed / 40);
    if (Math.abs(position - destination) < 0.5 || reducedMotion()) {
      write(destination);
      return;
    }
    write(position);
    applied = root.scrollTop;
    frame = requestAnimationFrame(step);
  };
  const off = useLiveMarkdown.subscribe((next, prev) => {
    const a = next[path],
      b = prev[path];
    if (paused) {
      if (a?.caretSeq !== b?.caretSeq) navigated = true;
      return;
    }
    if (!a || (a.topLine === b?.topLine && a.scrollSeq === b?.scrollSeq && a.sourceAtEnd === b?.sourceAtEnd)) return;
    // The editor scrolled because the preview pushed it; that position is already on screen.
    if (suppressed?.()) return;
    if (reducedMotion()) return align();
    if (frame) return;
    applied = position = root.scrollTop;
    lastTime = performance.now();
    frame = requestAnimationFrame(step);
  });
  root.addEventListener("wheel", stop, { passive: true });
  root.addEventListener("touchstart", stop, { passive: true });
  return {
    align,
    pause() {
      paused = true;
      stop();
    },
    resume() {
      paused = false;
      if (navigated) {
        navigated = false;
        align();
      }
    },
    /** Whether the preview is mid-animation, or was just positioned from here. */
    driven() {
      return frame !== 0 || performance.now() - written < 100;
    },
    dispose() {
      stop();
      off();
      root.removeEventListener("wheel", stop);
      root.removeEventListener("touchstart", stop);
    },
  };
}

/**
 * Keeps the source editor on the line at the top of the preview while the reader
 * scrolls the preview: the other half of the split layout's sync. One frame per
 * gesture, since a wheel reports far more scrolls than the editor needs.
 */
export function followMarkdownPreview(
  root: HTMLElement,
  lineAt: () => number,
  reveal: (line: number) => void,
  source: () => { driven(): boolean } | null,
) {
  let frame = 0;
  let last = -1;
  const onScroll = () => {
    // A preview moving because the source pushed it isn't the reader's gesture.
    if (source()?.driven()) return;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const line = Math.max(0, Math.floor(lineAt()));
      if (line === last) return;
      last = line;
      reveal(line);
    });
  };
  root.addEventListener("scroll", onScroll, { passive: true });
  return {
    dispose() {
      cancelAnimationFrame(frame);
      frame = 0;
      root.removeEventListener("scroll", onScroll);
    },
  };
}
