/**
 * Low-pass damped smooth scrolling within a scrollable container.
 * Uses a gentle quintic/cubic settle curve instead of abrupt native jumps.
 */
const activeAnimations = new WeakMap<HTMLElement, number>();

export function dampedScrollToElement(
  container: HTMLElement | null,
  target: HTMLElement | null,
  durationMs = 460
): void {
  if (!container || !target) return;

  const prevRaf = activeAnimations.get(container);
  if (prevRaf !== undefined) {
    cancelAnimationFrame(prevRaf);
  }

  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const relativeTop = targetRect.top - containerRect.top + container.scrollTop;
  const desiredTop = Math.max(
    0,
    relativeTop - container.clientHeight * 0.34 + targetRect.height * 0.5
  );
  const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
  const destination = Math.min(desiredTop, maxScroll);
  const startScroll = container.scrollTop;
  const delta = destination - startScroll;

  if (Math.abs(delta) < 2) return;

  const startTime = performance.now();
  const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 3.6);

  const step = (now: number) => {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / durationMs);
    container.scrollTop = startScroll + delta * easeOutQuart(progress);
    if (progress < 1) {
      const id = requestAnimationFrame(step);
      activeAnimations.set(container, id);
    } else {
      activeAnimations.delete(container);
    }
  };

  const id = requestAnimationFrame(step);
  activeAnimations.set(container, id);
}
