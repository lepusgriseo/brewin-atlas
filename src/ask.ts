// "Ask Atlas": a free question answered by a local model from a short, numbered evidence pack. No Obsidian imports →
// unit-testable.
//
// The plugin does the reasoning (scenario.ts, the counts, the links) and the model only words it. So the model is told
// to use nothing but the pack and to cite it, and what it writes is checked afterwards: a citation that isn't in the
// pack, a figure or a name the pack doesn't contain, and a claim with no citation are all flagged, never silently kept.

import type { EvidenceAge } from "./evidenceAge";
import type { Mention } from "./proposals";
import { Prediction, predictionsYaml, stampOf, stampYaml } from "./predictions";
import type { Scenario } from "./scenario";
import { niceDate } from "./sources";
import type { ScenarioSpec } from "./scenarioSpec";

export interface Evidence {
  /** "E1", "E2"… */
  id: string;
  text: string;
  /** The note it rests on, when it rests on one. */
  path?: string;
}

export interface Check {
  kind: "unknown-citation" | "unlisted-figure" | "unlisted-name" | "uncited" | "no-age" | "age-claim" | "unconfirmed";
  text: string;
}

// ── What kind of question it is ───────────────────────────────────────────

const BUY = /\b(buys?|bought|acquires?|acquired|acquisition|takes? over|takeover|merges? with|purchases?)\b/i;
const PASSIVE = /\b(?:bought|acquired|purchased|taken over|taken-over)\s+by\b/i;
const CLOSE = /\b(clos(?:e|es|ed|ure|ing)|block(?:s|ed|ade)?|shut(?:s| down|down)?|lost|loses|disrupt\w*|cut off|attack\w*|sunk|sinks)\b/i;
const OUTPUT = /\b(output|production|supply|outage|stops?|halts?|falls?|drops?)\b/i;

const target = (m: Mention): { link: string; label: string } => ({ link: m.named.path.replace(/\.md$/, ""), label: m.named.title });

/** The scenario the question is asking about, when it plainly is one. Anything else goes to the model as it stands. */
export function classify(question: string, mentions: Mention[]): ScenarioSpec | null {
  const orgs = mentions.filter((m) => m.named.kind === "organisation");
  const places = mentions.filter((m) => m.named.kind === "place");
  if (orgs.length >= 2 && (BUY.test(question) || PASSIVE.test(question))) {
    const passive = PASSIVE.exec(question);
    if (passive) {
      const buyer = orgs.find((o) => o.start > passive.index);
      const bought = orgs.find((o) => o.end <= passive.index);
      if (buyer && bought) return { type: "acquisition", acquirer: target(buyer), target: target(bought) };
    }
    const verb = BUY.exec(question);
    if (verb) {
      const before = orgs.filter((o) => o.end <= verb.index);
      const after = orgs.filter((o) => o.start >= verb.index + verb[0].length);
      if (before.length && after.length) return { type: "acquisition", acquirer: target(before[before.length - 1]), target: target(after[0]) };
    }
    return null;
  }
  if (places.length >= 1 && places.length <= 2) {
    if (CLOSE.test(question)) return { type: "closure", subject: target(places[0]) };
    if (OUTPUT.test(question)) return { type: "supply", subject: target(places[0]) };
  }
  return null;
}

// ── The evidence pack ─────────────────────────────────────────────────────

/** Roughly four characters a token: 6,000 keeps the pack well inside an 8k context with the question and the answer. */
export const PACK_CHARS = 6000;

/** A scenario, and whatever else was found about the names in the question, as numbered evidence. */
export function packOf(scenario: Scenario | null, extra: { text: string; path?: string; age?: string }[], limit = PACK_CHARS, ageNote?: string): Evidence[] {
  const raw: { text: string; path?: string }[] = [];
  const aged = (text: string, age?: string): string => (age ? `${text} ${age}` : text);
  // First, so it survives the size limit: how old everything below is.
  const note = ageNote ?? [scenario?.ageLine, scenario?.ageSources].filter(Boolean).join(" ");
  if (note) raw.push({ text: `How old the evidence is: ${note}` });
  if (scenario) {
    for (const l of scenario.facts) raw.push({ text: aged(l.text, l.age), path: l.refs[0] });
    for (const l of scenario.consequences) raw.push({ text: aged(l.text, l.age), path: l.refs[0] });
    for (const e of scenario.expectations) {
      if (e.fires === false) continue;
      for (const o of e.outcomes) {
        const bits = [`in the vault's events: ${o.vault}`, ...(o.ownDeals ? [`this buyer's own deals: ${o.ownDeals}`] : []), ...(o.track ? [`the user's own earlier calls on this: ${o.track}`] : []), ...o.research];
        raw.push({ text: `Pattern "${e.playbook}" ${e.fires === null ? "may apply (a condition can't be judged)" : "applies"}; ${o.outcome.replace(/-/g, " ")}: ${bits.join("; ")}.` });
      }
    }
    for (const n of scenario.news ?? []) raw.push({ text: n });
    for (const u of scenario.unknowns) raw.push({ text: `Not known: ${u}` });
  }
  raw.push(...extra.map((x) => ({ text: aged(x.text, x.age), ...(x.path ? { path: x.path } : {}) })));
  const out: Evidence[] = [];
  let used = 0;
  for (const r of raw) {
    const text = r.text.replace(/\s+/g, " ").trim();
    if (!text || used + text.length > limit) continue;
    used += text.length;
    out.push({ id: `E${out.length + 1}`, text, ...(r.path ? { path: r.path } : {}) });
  }
  return out;
}

export const SYSTEM_PROMPT = [
  "You answer a question using only the numbered evidence you are given. Rules:",
  "1. Use only facts that are in the evidence. Never add a fact, figure or name from memory.",
  "2. After every claim put the number of the evidence it rests on in square brackets, like [E3].",
  "3. Keep what the evidence records apart from what it only suggests. Say \"the evidence suggests\" for patterns, and give their counts as they are stated.",
  "4. If the evidence does not answer the question, or only part of it, say so plainly and say what is missing.",
  "5. Be brief: no more than 150 words. No advice, and no forecast beyond what the patterns say.",
  "6. When a scenario is named, the evidence was already worked out for that situation. Answer the question by reporting what it says: the facts, then what follows, then which patterns apply and how often they held. Do not say the question is unanswered when the evidence works it out.",
  "7. A line like \"X via Suez would be N km longer\" means that if the closed passage is avoided, the route X is N km longer than its usual route.",
  "8. Say how old the evidence is, using the \"as of\" dates and the \"How old the evidence is\" line in it. Never call anything current, present or up to date, and never give a date or an age that is not in the evidence. If the evidence says records are past how long their facts stay fresh, or due a refresh, say so.",
  "9. Evidence starting \"Unconfirmed report\" is not a fact. Never state what it says as fact: say that it is an unconfirmed report.",
].join("\n");

export function userPrompt(question: string, pack: Evidence[], scenario?: string): string {
  const body = pack.length ? pack.map((e) => `${e.id}: ${e.text}`).join("\n") : "(no evidence was found for this question)";
  return `${scenario ? `Scenario worked out: ${scenario}\n\n` : ""}Evidence:\n${body}\n\nQuestion: ${question.trim()}`;
}

// ── The model ─────────────────────────────────────────────────────────────

/** Only this computer: the question and the evidence are the vault's contents. */
export function addressProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "The Ollama address is not a web address.";
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "The Ollama address must start with http:// or https://.";
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(u.hostname) ? null : "Ask Atlas only talks to Ollama on this computer: use localhost or 127.0.0.1.";
}

export interface Reply {
  text: string;
  /** Tokens the model wrote, and milliseconds it took, as Ollama reports them. */
  tokens?: number;
  ms?: number;
}

/** The answer from an Ollama /api/chat reply, without any thinking it printed. */
export function readReply(json: unknown): Reply | string {
  const j = json as { message?: { content?: unknown }; error?: unknown; eval_count?: unknown; total_duration?: unknown } | null;
  if (typeof j?.error === "string") return `Ollama said: ${j.error}`;
  const content = j?.message?.content;
  if (typeof content !== "string") return "Ollama sent no answer.";
  const text = content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (!text) return "Ollama sent an empty answer.";
  return {
    text,
    ...(typeof j?.eval_count === "number" ? { tokens: j.eval_count } : {}),
    ...(typeof j?.total_duration === "number" ? { ms: Math.round(j.total_duration / 1e6) } : {}),
  };
}

// ── Checking what it wrote ────────────────────────────────────────────────

/** Sentences and lines, without a lookbehind (iOS before 16.4 lacks them). */
function sentencesOf(text: string): string[] {
  return text.replace(/([.!?])\s+/g, "$1\n").split(/\n+/).map((s) => s.trim()).filter(Boolean);
}

/** A word without a plural s or possessive, lower case, so "Farms" finds "Farm". */
function stem(w: string): string {
  return w.toLowerCase().replace(/[’']s$/, "").replace(/s$/, "");
}

const wordCache = new Map<string, Set<string>>();
function words_of(text: string): Set<string> {
  let set = wordCache.get(text);
  if (!set) {
    if (wordCache.size > 20) wordCache.clear();
    set = new Set([...text.matchAll(/\p{L}[\p{L}'’-]*/gu)].map((m) => stem(m[0])));
    wordCache.set(text, set);
  }
  return set;
}

const digits = (s: string): string => s.replace(/,/g, "");

/** Everything the answer says that the evidence does not back. An empty list is not a guarantee, only no flag. */
/** What the checks need to know about how old the evidence is. */
export type AgeFacts = Pick<EvidenceAge, "oldest" | "oldestMonths" | "stale">;

export function checkAnswer(answer: string, pack: Evidence[], question: string, age?: AgeFacts): Check[] {
  const checks: Check[] = [];
  const known = new Set(pack.map((e) => e.id));
  const evidence = pack.map((e) => e.text).join(" ");
  const haystack = `${evidence} ${question}`.toLowerCase();
  const evidenceNumbers = new Set([...digits(evidence + " " + question).matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]));

  const cited = new Set<string>();
  for (const m of answer.matchAll(/\[([^\]]*)\]/g)) for (const id of m[1].matchAll(/E\d+/g)) cited.add(id[0]);
  for (const id of cited) if (!known.has(id)) checks.push({ kind: "unknown-citation", text: `Cites ${id}, which is not in the evidence.` });

  const prose = answer.replace(/\[[^\]]*\]/g, " ");
  const seen = new Set<string>();
  for (const m of digits(prose).matchAll(/\d+(?:\.\d+)?/g)) {
    const n = m[0];
    if (seen.has(n) || evidenceNumbers.has(n)) continue;
    // A list's own numbering ("1. …") is not a figure.
    if (new RegExp(`(^|\\n)\\s*${n}\\.\\s`).test(answer)) continue;
    seen.add(n);
    checks.push({ kind: "unlisted-figure", text: `The figure ${n} is not stated in the evidence (it may be a sum or a rounding the model made).` });
  }

  const sentences = sentencesOf(prose);
  const names = new Set<string>();
  for (const s of sentences) {
    const words = [...s.matchAll(/\p{L}[\p{L}'’-]*/gu)];
    let i = 1;
    while (i < words.length) {
      if (/^\p{Lu}/u.test(words[i][0])) {
        let j = i;
        while (j + 1 < words.length && /^\p{Lu}/u.test(words[j + 1][0]) && words[j + 1].index === words[j].index + words[j][0].length + 1) j++;
        const name = s.slice(words[i].index, words[j].index + words[j][0].length);
        const listed = [...name.matchAll(/\p{L}[\p{L}'’-]*/gu)].map((m) => m[0]).every((w) => words_of(haystack).has(stem(w)));
        if (!names.has(name) && !listed && !/^(The|This|That|These|In|It|E\d+)$/.test(name)) {
          names.add(name);
          checks.push({ kind: "unlisted-name", text: `The name "${name}" is not in the evidence.` });
        }
        i = j + 1;
      } else i++;
    }
  }

  const MISSING = /\b(not recorded|no evidence|does not|doesn't|unknown|can't|cannot|missing|not known|nothing|no record)\b/i;
  const cites = (s: string): boolean => /\[[^\]]*E\d+/.test(s);
  const raw = sentencesOf(answer);
  for (const s of raw) {
    if (s.split(/\s+/).length < 5 || cites(s) || MISSING.test(s)) continue;
    checks.push({ kind: "uncited", text: `No citation: "${s.length > 110 ? `${s.slice(0, 110)}…` : s}"` });
  }
  const unconfirmed = new Set(pack.filter((e) => e.text.startsWith("Unconfirmed report")).map((e) => e.id));
  for (const s of raw) {
    const ids = [...s.matchAll(/\[([^\]]*)\]/g)].flatMap((m) => m[1].match(/E\d+/g) ?? []);
    // Cited alongside something on record, the claim may rest on that instead.
    if (!ids.length || !ids.every((id) => unconfirmed.has(id)) || /\b(unconfirmed|reportedly|reports?|reported|according to|claims?)\b/i.test(s)) continue;
    checks.push({ kind: "unconfirmed", text: `States an unconfirmed report as fact: "${s.length > 110 ? `${s.slice(0, 110)}…` : s}"` });
  }
  if (age) {
    const since = age.oldest ? `from ${niceDate(age.oldest)}` : "undated";
    if (!/\bas of\b|\b(?:19|20)\d\d\b|\b\d+ (?:months?|years?) old\b|\bundated\b|\bthis month\b/i.test(answer)) {
      checks.push({ kind: "no-age", text: `Does not say how old the evidence is (the oldest is ${since}).` });
    }
    if (/\b(currently|at present|right now|up to date|up-to-date|as it stands|today)\b/i.test(answer) && ((age.oldestMonths ?? 0) >= 12 || age.stale > 0)) {
      checks.push({ kind: "age-claim", text: `Calls something current, but the evidence is ${since}${age.stale ? ` and ${age.stale.toLocaleString("en-GB")} of its records are past how long their facts stay fresh` : ""}.` });
    }
  }
  return checks;
}

// ── Saving it ─────────────────────────────────────────────────────────────

/** A file name from the question: nothing a phone or Sync refuses. */
export function questionName(question: string): string {
  const clean = question.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();
  return clean.slice(0, 80).trim() || "Question";
}

export interface Asked {
  question: string;
  answer: string;
  model: string;
  date: string;
  pack: Evidence[];
  checks: Check[];
  /** The scenario the question was taken for, if any. */
  scenario?: ScenarioSpec["type"];
  tokens?: number;
  ms?: number;
  /** What the scenario worked out expects, frozen so it can be checked later. */
  predictions?: Prediction[];
  /** How old the evidence the model was given is; absent when none of it could be dated. */
  evidence?: EvidenceAge;
}

/** The saved note: the answer, what was flagged, and the evidence it rested on, linked. */
export function questionNote(a: Asked, link: (path: string) => string): string {
  const out = [
    "---",
    "tags:",
    "  - Question",
    "type: question",
    "trust: unverified",
    `model: ${a.model}`,
    `asked: ${a.date}`,
    ...(a.scenario ? [`scenario: ${a.scenario}`] : []),
    `flags: ${a.checks.length}`,
    ...stampYaml(stampOf(a.evidence)),
    ...predictionsYaml(a.predictions ?? []),
    "source: Answered by a local model from the vault's own notes; nothing here is verified",
    "---",
    `# ${a.question.trim()}`,
    "",
    "> [!warning] Unverified",
    `> Written by ${a.model} on ${a.date} from the evidence below and nothing else. Check it against the notes before relying on it.`,
    "",
    "## Answer",
    "",
    a.answer.trim(),
    "",
    "## Checks",
    "",
    ...(a.checks.length ? a.checks.map((c) => `- ${c.text}`) : ["Nothing was flagged. That is not a guarantee: the checks only catch a citation, a figure or a name the evidence lacks."]),
    "",
    "## Evidence",
    "",
    ...(a.pack.length ? a.pack.map((e) => `- ${e.id}: ${e.text}${e.path ? ` ${link(e.path)}` : ""}`) : ["None was found."]),
    "",
  ];
  return out.join("\n");
}
