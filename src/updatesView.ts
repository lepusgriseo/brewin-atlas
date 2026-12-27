// The Updates tab: what the feed says has changed, set out by how sure it is, to be applied or rejected.

import { App, Modal } from "obsidian";

import { ClaimState, Report } from "./claims";
import { niceDate } from "./sources";
import { Change, describeChange } from "./proposals";
import { runAsync } from "./runAsync";
import { GROUPS, propertyOf, Row } from "./updates";
import { Run, Updates } from "./updatesHost";
import { Approval } from "./updateWriter";

const MARKS: Record<ClaimState, string> = { confirmed: "✓ Confirmed", conflict: "⚠ Conflicting", waiting: "… One source", older: "⏷ Older" };
/** Rows drawn in a group at once; deciding them brings up the next. */
const PAGE = 20;

/** What has been opened, ticked or picked, kept while the tab is redrawn. */
const open = new Set<ClaimState>(GROUPS.filter((g) => !g.folded).map((g) => g.state));
const unticked = new Set<string>();
const picked = new Map<string, string>();

export interface UpdatesViewActions {
  app: App;
  updates: Updates;
  openNote: (path: string, newTab: boolean) => void;
}

const changeId = (row: Row, i: number): string => `${row.claim.key}#${i}`;

const approvalOf = (row: Row): Approval => ({
  claim: row.claim,
  changes: row.claim.changes.filter((_, i) => !unticked.has(changeId(row, i))),
  old: row.old,
});

function button(parent: HTMLElement, text: string, press: () => unknown, plain = false): HTMLButtonElement {
  const b = parent.createEl("button", { cls: plain ? "brewin-atlas-update-btn" : "brewin-atlas-update-btn is-go", text });
  b.addEventListener("click", () => runAsync(async () => {
    b.disabled = true;
    await press();
  }));
  return b;
}

function link(parent: HTMLElement, v: UpdatesViewActions, text: string, path: string): void {
  const a = parent.createEl("a", { text });
  a.addEventListener("click", (e) => {
    e.preventDefault();
    v.openNote(path, e.ctrlKey || e.metaKey);
  });
}

function report(parent: HTMLElement, v: UpdatesViewActions, r: Report): void {
  const el = parent.createDiv({ cls: "brewin-atlas-update-report" });
  el.createDiv({ cls: "brewin-atlas-update-quote", text: `“${r.evidence}”` });
  const meta = el.createDiv({ cls: "brewin-atlas-update-meta" });
  meta.createSpan({ text: `${r.publisher || "no publisher"}, ${niceDate(r.date) ?? r.date} · ` });
  link(meta, v, "article", r.article);
  if (r.url && /^https?:\/\//i.test(r.url)) {
    meta.createSpan({ text: " · " });
    meta.createEl("a", { text: "web page", href: r.url, attr: { target: "_blank", rel: "noopener" } });
  }
  if (r.model) meta.createSpan({ cls: "brewin-atlas-update-model", text: "read by the model" });
}

/** The body of one claim: what would change, why it is grouped here, and what was said. */
function detail(parent: HTMLElement, v: UpdatesViewActions, row: Row): void {
  const move = parent.createDiv({ cls: "brewin-atlas-update-move" });
  if (row.old !== null) {
    move.createSpan({ cls: "brewin-atlas-update-old", text: row.old });
    move.createSpan({ text: " → " });
  }
  move.createSpan({ cls: "brewin-atlas-update-new", text: row.next });
  parent.createDiv({ cls: "brewin-atlas-update-why", text: row.claim.why });
  if (row.claim.changes.length > 1) {
    const list = parent.createDiv({ cls: "brewin-atlas-update-changes" });
    row.claim.changes.forEach((c: Change, i) => {
      const label = list.createEl("label");
      const box = label.createEl("input", { type: "checkbox" });
      box.checked = !unticked.has(changeId(row, i));
      box.addEventListener("change", () => {
        if (box.checked) unticked.delete(changeId(row, i));
        else unticked.add(changeId(row, i));
      });
      label.createSpan({ text: describeChange(c, v.updates.title) });
    });
  }
  for (const r of row.claim.reports) report(parent, v, r);
}

function card(parent: HTMLElement, v: UpdatesViewActions, rows: Row[]): void {
  const [first] = rows;
  const state = first.claim.state;
  const el = parent.createDiv({ cls: `brewin-atlas-card brewin-atlas-update is-${state}` });
  const head = el.createDiv({ cls: "brewin-atlas-update-head" });
  head.createSpan({ cls: "brewin-atlas-update-mark", text: MARKS[state] });
  const note = first.claim.changes[0];
  const path = note.kind === "event" ? note.entities[0] : note.note;
  const name = head.createSpan({ cls: "brewin-atlas-update-name" });
  if (v.app.vault.getAbstractFileByPath(path)) link(name, v, first.name, path);
  else name.setText(first.name);

  if (state === "conflict") {
    // One of them at most: the choice is what is applied, and the others are rejected with it.
    const key = propertyOf(first.claim);
    for (const row of rows) {
      const option = el.createDiv({ cls: "brewin-atlas-update-option" });
      const label = option.createEl("label");
      const radio = label.createEl("input", { type: "radio", attr: { name: key } });
      radio.checked = picked.get(key) === row.claim.key;
      radio.addEventListener("change", () => picked.set(key, row.claim.key));
      label.createSpan({ text: "Use this one" });
      detail(option, v, row);
    }
    const actions = el.createDiv({ cls: "brewin-atlas-update-actions" });
    const go = button(actions, "Apply the one picked", async () => {
      const chosen = rows.find((r) => r.claim.key === picked.get(key));
      if (!chosen) {
        go.disabled = false;
        go.setText("Pick a value first");
        return;
      }
      await v.updates.apply([approvalOf(chosen)], rows.filter((r) => r !== chosen).map((r) => r.claim));
    });
    button(actions, "Reject all", () => v.updates.reject(rows.map((r) => r.claim)), true);
    return;
  }

  detail(el, v, first);
  const actions = el.createDiv({ cls: "brewin-atlas-update-actions" });
  const label = state === "waiting" ? "Apply (only one source)" : state === "older" ? "Apply (older than the record)" : "Apply";
  button(actions, label, () => v.updates.apply([approvalOf(first)]));
  button(actions, "Reject", () => v.updates.reject([first.claim]), true);
}

/** Says what Apply all will do before it does it. */
class ApplyAllModal extends Modal {
  constructor(
    app: App,
    private rows: Row[],
    private updates: Updates
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("brewin-atlas-scenario-modal");
    this.titleEl.setText(`Apply ${this.rows.length} confirmed changes`);
    const list = this.contentEl.createEl("ul");
    for (const row of this.rows) {
      for (const c of approvalOf(row).changes) list.createEl("li", { text: describeChange(c, this.updates.title) });
    }
    const actions = this.contentEl.createDiv({ cls: "brewin-atlas-update-actions" });
    button(actions, "Apply all", async () => {
      this.close();
      await this.updates.apply(this.rows.map(approvalOf));
    });
    button(actions, "Cancel", () => this.close(), true);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

function runs(root: HTMLElement, v: UpdatesViewActions, list: Run[]): void {
  if (!list.length) return;
  const box = root.createDiv({ cls: "brewin-atlas-update-group" });
  box.createDiv({ cls: "brewin-atlas-update-group-title", text: "Applied before" });
  for (const run of list) {
    const el = box.createDiv({ cls: "brewin-atlas-card brewin-atlas-update" });
    link(el.createDiv({ cls: "brewin-atlas-update-name" }), v, `${run.name}${run.undone ? " (undone)" : ""}`, run.path);
    for (const line of run.lines) el.createDiv({ cls: "brewin-atlas-update-meta", text: line });
    if (!run.undone) button(el.createDiv({ cls: "brewin-atlas-update-actions" }), "Undo this run", () => v.updates.undoRun(run.path), true);
  }
}

export function renderUpdates(root: HTMLElement, v: UpdatesViewActions): void {
  const top = root.createDiv({ cls: "brewin-atlas-update-top" });
  const { updates } = v;
  if (updates.reading) {
    top.createDiv({ cls: "brewin-atlas-intel-empty", text: "Reading the feed…" });
    return;
  }
  top.createDiv({
    cls: "brewin-atlas-intel-empty",
    text: updates.read ? "Read by simple rules, so check each against its article. Nothing is written until you apply it." : "Nothing is written to a note until you apply it here.",
  });
  button(top, updates.read ? "Read the feed again" : "Read the feed", () => updates.find(), updates.read);

  if (updates.read) {
    const rows = updates.rows();
    if (!rows.length) root.createDiv({ cls: "brewin-atlas-intel-empty", text: "Nothing to decide." });
    for (const group of GROUPS) {
      const mine = rows.filter((r) => r.claim.state === group.state);
      if (!mine.length) continue;
      const box = root.createDiv({ cls: "brewin-atlas-update-group" });
      const head = box.createEl("button", {
        cls: "brewin-atlas-update-group-title",
        text: `${open.has(group.state) ? "▾" : "▸"} ${group.title} (${mine.length})`,
        attr: { "aria-expanded": String(open.has(group.state)) },
      });
      const body = box.createDiv();
      const draw = (): void => {
        body.empty();
        head.setText(`${open.has(group.state) ? "▾" : "▸"} ${group.title} (${mine.length})`);
        head.setAttr("aria-expanded", String(open.has(group.state)));
        if (!open.has(group.state)) return;
        if (group.state === "confirmed" && mine.length > 1) button(body, "Apply all…", () => new ApplyAllModal(v.app, mine, updates).open());
        const together = new Map<string, Row[]>();
        for (const r of mine) {
          const key = group.state === "conflict" ? propertyOf(r.claim) : r.claim.key;
          together.set(key, [...(together.get(key) ?? []), r]);
        }
        for (const set of [...together.values()].slice(0, PAGE)) card(body, v, set);
      };
      head.addEventListener("click", () => {
        if (!open.delete(group.state)) open.add(group.state);
        draw();
      });
      draw();
    }
  }

  const slot = root.createDiv();
  runAsync(async () => {
    const list = await updates.runs();
    if (slot.isConnected) runs(slot, v, list);
  });
}
