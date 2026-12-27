// Whether the map is light or dark, apart from Obsidian's own setting. No Obsidian imports → unit-testable.
//
// "follow" leaves the map to Obsidian's theme. "light" and "dark" fix it for this map only: the world, the routes, the
// cards and the pins all take that look, and the street tiles are darkened to match.

export type MapTheme = "follow" | "light" | "dark";

export const MAP_THEMES: MapTheme[] = ["follow", "light", "dark"];

export function parseMapTheme(v: unknown): MapTheme {
  return MAP_THEMES.find((t) => t === v) ?? "follow";
}

/** The one a tap on the button chooses next. */
export function nextMapTheme(t: MapTheme): MapTheme {
  return MAP_THEMES[(MAP_THEMES.indexOf(t) + 1) % MAP_THEMES.length];
}

export function mapThemeLabel(t: MapTheme): string {
  return t === "follow" ? "Follow Obsidian" : t === "light" ? "Light map" : "Dark map";
}

export function mapThemeIcon(t: MapTheme): string {
  return t === "follow" ? "monitor" : t === "light" ? "sun" : "moon";
}

/** Whether the map is dark now, given whether Obsidian is. */
export function isDarkMap(t: MapTheme, obsidianDark: boolean): boolean {
  return t === "follow" ? obsidianDark : t === "dark";
}

/** The class that fixes the look on the map's own element; none when it follows Obsidian. */
export function themeClass(t: MapTheme): "theme-light" | "theme-dark" | null {
  return t === "follow" ? null : t === "light" ? "theme-light" : "theme-dark";
}
