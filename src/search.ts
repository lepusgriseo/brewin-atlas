// What "Find a place or topic" searches over. No Obsidian imports → unit-testable.

import { LinkGraph, Pin } from "./types";

export interface SearchItem {
  /** A place goes to the map; any other world note opens in Relations. */
  kind: "place" | "topic";
  /** Vault path. */
  id: string;
  title: string;
  /** "Port · Netherlands", or the folder a topic is filed in. */
  detail: string;
}

/**
 * Every pin as a place, then every other real note in the world graph as a topic. A note that is
 * both — a country with a capital pin — is offered once, as the place, because the map can show
 * it and Relations is one tap away from its popup.
 */
export function searchItems(pins: Pin[], graph: LinkGraph, categoryLabel: (id: string) => string): SearchItem[] {
  const out: SearchItem[] = [];
  const seen = new Set<string>();
  for (const pin of pins) {
    const where = pin.fields.get("Country")?.[0]?.label;
    out.push({ kind: "place", id: pin.path, title: pin.title, detail: [categoryLabel(pin.category), where].filter(Boolean).join(" · ") });
    seen.add(pin.path);
  }
  for (const node of graph.nodes.values()) {
    if (!node.real || seen.has(node.id)) continue;
    const folder = node.id.includes("/") ? node.id.slice(0, node.id.lastIndexOf("/")) : "";
    out.push({ kind: "topic", id: node.id, title: node.title, detail: folder.split("/").pop() ?? "" });
  }
  return out;
}
