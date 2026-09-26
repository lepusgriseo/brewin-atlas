// Turning a path into something readable. No Obsidian imports → unit-testable, which matters
// because the exact rendering is the whole product here: a route nobody can read is a route
// nobody trusts.

import { GraphPath, LinkGraph, NodeId, PathStep, Suggestion, SuggestionReason } from "./types";

export function glyph(step: PathStep): string {
  switch (step.type) {
    case "up":
      return step.dir === "forward" ? "↑" : "↓";
    case "dangling":
    case "tag":
      return "⇄";
    default:
      return step.dir === "forward" ? "→" : "←";
  }
}

export function titleOf(graph: LinkGraph, id: NodeId): string {
  return graph.nodes.get(id)?.title ?? id.replace(/\.md$/, "");
}

export interface PathToken {
  kind: "node" | "connector";
  text: string;
  /** Present on real note tokens — what to open when the chip is clicked. */
  id?: NodeId;
  /** Longer explanation, shown by the "why?" toggle. */
  detail?: string;
}

/**
 * A path as alternating note and connector chips.
 *
 * A bridge through a missing note or a tag is *collapsed*: the virtual node is not a place you
 * can go, so `LANs ⇄ MAC ⇄ BGP` would imply a stop that doesn't exist. It renders as a single
 * connector, `LANs —⇄ MAC— BGP`, which is what actually happened.
 */
export function pathTokens(graph: LinkGraph, path: GraphPath): PathToken[] {
  const tokens: PathToken[] = [];
  tokens.push({ kind: "node", text: titleOf(graph, path.nodes[0]), id: path.nodes[0] });

  for (let i = 0; i < path.steps.length; i++) {
    const step = path.steps[i];
    const next = path.steps[i + 1];
    const virtualHop = (step.type === "dangling" || step.type === "tag") && next && next.type === step.type;

    if (virtualHop) {
      const label = step.type === "tag" ? "#" + step.via : step.via;
      tokens.push({
        kind: "connector",
        text: `⇄ ${label}`,
        detail:
          step.type === "tag"
            ? `both tagged ${label} · cost ${round(step.cost + next.cost)}`
            : `both link the missing note "${step.via}" · cost ${round(step.cost + next.cost)}`,
      });
      tokens.push({ kind: "node", text: titleOf(graph, next.to), id: next.to });
      i++; // the pair was consumed as one connector
      continue;
    }

    tokens.push({
      kind: "connector",
      text: glyph(step),
      detail: `${describe(step)} · cost ${round(step.cost)}`,
    });
    tokens.push({ kind: "node", text: titleOf(graph, step.to), id: step.to });
  }
  return tokens;
}

function describe(step: PathStep): string {
  switch (step.type) {
    case "up":
      return step.dir === "forward" ? "parent of" : "child of";
    case "fm":
      return step.dir === "forward" ? "frontmatter link" : "frontmatter backlink";
    case "dangling":
      return `links the missing note "${step.via}"`;
    case "tag":
      return `tagged ${step.via}`;
    default:
      return step.dir === "forward" ? "links to" : "linked from";
  }
}

function round(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

/** Flat one-line rendering — `LANs ↑ Networking → BGP`. */
export function formatPath(graph: LinkGraph, path: GraphPath): string {
  return pathTokens(graph, path)
    .map((t) => t.text)
    .join(" ");
}

export function pathSummary(path: GraphPath): string {
  const hops = path.steps.length;
  return `${hops} hop${hops === 1 ? "" : "s"} · cost ${round(path.cost)}`;
}

/**
 * Why a note was suggested, in one line.
 *
 * A suggestion with no stated reason is a black box, and the first bad one costs you the
 * user's trust in every later good one — so this is not decoration.
 */
export function reasonText(reasons: SuggestionReason[]): string {
  return reasons.map(oneReason).join(" · ");
}

function oneReason(r: SuggestionReason): string {
  switch (r.kind) {
    case "mention":
      return `mentions "${r.text}"`;
    case "shared-links":
      return `${r.count} shared link${r.count === 1 ? "" : "s"}`;
    case "terms":
      return `shared terms: ${r.terms.join(", ")}`;
    case "tags":
      return `shared tag${r.tags.length === 1 ? "" : "s"}: ${r.tags.join(", ")}`;
    case "sibling":
      return `also under ${r.parent}`;
  }
}

export function suggestionLine(s: Suggestion): string {
  return `${s.title} — ${reasonText(s.reasons)}`;
}

/**
 * Display labels that tell same-named notes apart.
 *
 * This vault really does have `CCNA/VLANs.md` and `CCNA/Flashcards/VLANs.md`, so a suggestion
 * list can otherwise show the same word twice and look broken. Only the ambiguous ones get a
 * folder — qualifying every row would be noise.
 */
export function disambiguateTitles(items: { path: NodeId; title: string }[]): Map<NodeId, string> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.title, (counts.get(item.title) ?? 0) + 1);

  const labels = new Map<NodeId, string>();
  for (const item of items) {
    const slash = item.path.lastIndexOf("/");
    const folder = slash > 0 ? item.path.slice(0, slash) : "";
    labels.set(item.path, (counts.get(item.title) ?? 0) > 1 && folder ? `${item.title} — ${folder}` : item.title);
  }
  return labels;
}
