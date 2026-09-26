// A literal GraphInput mirroring the real Networking corner of the vault, plus a synthetic
// `Dictionary` hub at its real degree (172).
//
// The three `up:` spellings below are the ones actually on disk — path+alias, path-only and
// bare name — because resolving all three to one node is the single thing most likely to break.
// LANs also repeats its `up:` target in `links`, and BGP does not: that reproduces both possible
// answers to "does Obsidian fold frontmatter links into resolvedLinks?", which is undocumented.

import { GraphInput, NoteInput } from "../../../src/connections/types";

export const CS = "02_Notes/Computer Science/Computer Science.md";
export const NETWORKING = "02_Notes/Computer Science/Networking/Networking.md";
export const LANS = "02_Notes/Computer Science/Networking/LAN/Local Area Networks (LANs).md";
export const ROUTING = "02_Notes/Computer Science/Networking/Routing Protocols/Routing Protocols.md";
export const BGP = "02_Notes/Computer Science/Networking/Routing Protocols/Border Gateway Protocol (BGP).md";
export const SWITCHING = "02_Notes/Computer Science/Networking/Switching/Switching.md";
export const DICTIONARY = "05_Resources/Dictionary.md";
export const ARCHIVED = "_Archive/Weeks - 2024/2024-W12.md";

function note(partial: Partial<NoteInput> & { path: string; title: string }): NoteInput {
  return {
    aliases: [],
    tags: [],
    frontmatterLinks: [],
    links: [],
    danglingLinks: [],
    ...partial,
  };
}

/** 170 filler notes so `Dictionary` reaches its real degree of 172 (these two plus LANs and BGP). */
const filler: NoteInput[] = Array.from({ length: 170 }, (_, i) =>
  note({ path: `05_Resources/Filler/Term ${i}.md`, title: `Term ${i}`, links: [DICTIONARY] })
);

export const networkingInput: GraphInput = {
  notes: [
    note({ path: CS, title: "Computer Science", tags: ["ComputerScience"] }),

    note({
      path: NETWORKING,
      title: "Networking",
      tags: ["ComputerScience/Networking"],
      // Path-only spelling, no alias.
      frontmatterLinks: [{ key: "up", target: CS, raw: "02_Notes/Computer Science/Computer Science" }],
      // The real MOC table links every note in the folder.
      links: [LANS, BGP, SWITCHING, ROUTING],
    }),

    note({
      path: LANS,
      title: "Local Area Networks (LANs)",
      tags: ["ComputerScience/Networking"],
      // Path + alias spelling.
      frontmatterLinks: [
        { key: "up", target: NETWORKING, raw: "02_Notes/Computer Science/Networking/Networking|Networking" },
      ],
      // NETWORKING repeated here on purpose — the "frontmatter links are folded in" case.
      links: [NETWORKING, SWITCHING, DICTIONARY],
      danglingLinks: ["bus", "star", "ring", "mesh", "MAC", "Routers", "mac"],
    }),

    note({
      path: ROUTING,
      title: "Routing Protocols",
      frontmatterLinks: [{ key: "up", target: NETWORKING, raw: "02_Notes/Computer Science/Networking/Networking" }],
      links: [BGP],
    }),

    note({
      path: BGP,
      title: "Border Gateway Protocol (BGP)",
      tags: ["ComputerScience/Networking"],
      // Bare-name spelling — the commonest in the vault (only 87 of 3,282 use a path).
      frontmatterLinks: [{ key: "up", target: ROUTING, raw: "Routing Protocols" }],
      // ROUTING deliberately absent — the "not folded in" case.
      links: [DICTIONARY],
      danglingLinks: ["MAC#Format", "Routers", "AS"],
    }),

    note({
      path: SWITCHING,
      title: "Switching",
      tags: ["ComputerScience/Networking"],
      frontmatterLinks: [{ key: "up", target: NETWORKING, raw: "Networking" }],
    }),

    note({ path: DICTIONARY, title: "Dictionary" }),

    // Excluded by default — must not appear as a node, and must not contribute its links.
    note({
      path: ARCHIVED,
      title: "2024-W12",
      frontmatterLinks: [{ key: "up", target: NETWORKING, raw: "Networking" }],
      links: [LANS, BGP],
    }),

    ...filler,
  ],
};

/**
 * The same vault with the Networking MOC's direct link to BGP removed.
 *
 * That leaves the honest route three hops (LANs ↑ Networking ↓ Routing Protocols ↓ BGP) while
 * the `Dictionary` shortcut is only two — which is the situation the hub penalty exists for,
 * and the only shape in which "penalty on" and "penalty off" can give different answers.
 */
export function withoutMocShortcut(): GraphInput {
  return {
    notes: networkingInput.notes.map((n) =>
      n.path === NETWORKING ? { ...n, links: n.links.filter((l) => l !== BGP) } : n
    ),
  };
}
