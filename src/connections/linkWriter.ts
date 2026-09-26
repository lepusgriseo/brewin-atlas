import { App, Editor, MarkdownView, TFile } from "obsidian";
import { appendToSection, containsLink } from "./sectionEdit";
import { ConnectionsSettings } from "./settings";

export type InsertResult = "written" | "already-linked" | "failed";

/**
 * The only code here that changes a user's notes.
 *
 * Two rules it does not bend: link text always comes from Obsidian's own
 * `generateMarkdownLink`, so the vault's wikilink/shortest-path preferences are honoured rather
 * than second-guessed; and the target is re-checked inside the write itself. A suggestion list
 * can be seconds stale, and quietly writing a duplicate link into someone's note is the worst
 * thing this plugin could do.
 */
export class LinkWriter {
  constructor(
    private readonly app: App,
    private settings: ConnectionsSettings
  ) {}

  setSettings(settings: ConnectionsSettings): void {
    this.settings = settings;
  }

  async insert(sourcePath: string, targetPath: string, editor?: Editor): Promise<InsertResult> {
    const source = this.app.vault.getAbstractFileByPath(sourcePath);
    const target = this.app.vault.getAbstractFileByPath(targetPath);
    if (!(source instanceof TFile) || !(target instanceof TFile)) return "failed";

    if (this.app.metadataCache.resolvedLinks[sourcePath]?.[targetPath]) return "already-linked";
    const linkText = this.app.fileManager.generateMarkdownLink(target, sourcePath);

    try {
      switch (this.settings.insertTarget) {
        case "cursor": {
          const active = editor ?? this.app.workspace.getActiveViewOfType(MarkdownView)?.editor;
          if (!active) return "failed";
          active.replaceSelection(linkText);
          return "written";
        }
        case "frontmatter": {
          let skipped = false;
          await this.app.fileManager.processFrontMatter(source, (fm: Record<string, unknown>) => {
            const existing = Array.isArray(fm.related) ? (fm.related as string[]) : fm.related ? [String(fm.related)] : [];
            if (existing.some((v) => containsLink(String(v), target.basename))) {
              skipped = true;
              return;
            }
            fm.related = [...existing, linkText];
          });
          return skipped ? "already-linked" : "written";
        }
        default: {
          let skipped = false;
          await this.app.vault.process(source, (content) => {
            if (containsLink(content, target.basename)) {
              skipped = true;
              return content;
            }
            return appendToSection(content, this.settings.insertHeading, `- ${linkText}`);
          });
          return skipped ? "already-linked" : "written";
        }
      }
    } catch {
      return "failed";
    }
  }
}
