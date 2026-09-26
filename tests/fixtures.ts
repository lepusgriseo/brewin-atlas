// A slice of feed shaped like the real vault: Congolese cobalt, Chilean copper, a shipping story.

import { Article, Entity } from "../src/feedTypes";
import { makeRef } from "../src/article";

export const TODAY = "2026-08-08";

export function article(
  title: string,
  published: string | null,
  entities: string[],
  extra: Partial<Article> = {}
): Article {
  return {
    path: `07_Feed/${title}.md`,
    title,
    url: "https://example.com/" + title.toLowerCase().replace(/\W+/g, "-"),
    published,
    retrieved: TODAY,
    source: "Reuters",
    entities: entities.map((e) => makeRef(e, `05_Resources/${e}.md`)),
    tags: ["Article", "Source/Reuters"],
    ...extra,
  };
}

export function entity(title: string, watched = false): Entity {
  return {
    path: `05_Resources/${title}.md`,
    title,
    aliases: [],
    kind: "other",
    watched,
  };
}

/** Cobalt is hot this week; copper is steady; potash has gone quiet. */
export const FEED: Article[] = [
  article("Congo cobalt export quota tightened", "2026-08-07", ["Cobalt", "DR Congo", "Glencore"]),
  article("Kamoto output falls", "2026-08-06", ["Cobalt", "DR Congo", "Kamoto", "Glencore"]),
  article("Cobalt price rallies", "2026-08-04", ["Cobalt", "Glencore"]),
  article("Escondida wage talks open", "2026-07-30", ["Copper", "Chile", "Escondida"]),
  article("Chile copper output steady", "2026-07-20", ["Copper", "Chile"]),
  article("Copper demand forecast raised", "2026-07-10", ["Copper"]),
  article("Potash contract settled", "2026-05-02", ["Potash", "Canada"]),
];
