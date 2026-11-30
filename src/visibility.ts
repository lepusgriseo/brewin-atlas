// Drawing only what is on screen. A view in a background tab or a closed drawer is marked stale
// instead of redrawn, and drawn when it next appears.

/** Whether an element is laid out on screen — not in a background tab or a collapsed sidebar. */
export function isShown(el: HTMLElement): boolean {
  const withShown = el as HTMLElement & { isShown?: () => boolean };
  return typeof withShown.isShown === "function" ? withShown.isShown() : el.offsetParent !== null;
}

/**
 * Call `onShown` when `el` is laid out again — a tab brought forward, a drawer opened. Going from
 * hidden to shown always changes an element's size, so a ResizeObserver hears it without relying
 * on which workspace events Obsidian happens to fire. The caller disconnects it on close.
 */
export function whenShown(el: HTMLElement, onShown: () => void): ResizeObserver {
  const observer = new ResizeObserver(() => {
    if (isShown(el)) onShown();
  });
  observer.observe(el);
  return observer;
}
