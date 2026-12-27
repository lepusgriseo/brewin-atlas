// A folder of small files under the plugin's own folder, for what is derived from the notes and can be rebuilt.

import { App, normalizePath } from "obsidian";

import { IndexFiles } from "./relationIndex";

export function folderFiles(app: App, dir: string): IndexFiles {
  const adapter = app.vault.adapter;
  const full = (p: string) => normalizePath(`${dir}/${p}`);
  const made = new Set<string>();
  const folder = async (path: string): Promise<void> => {
    if (made.has(path)) return;
    if (!(await adapter.exists(path))) await adapter.mkdir(path);
    made.add(path);
  };
  return {
    read: async (p) => ((await adapter.exists(full(p))) ? adapter.read(full(p)) : null),
    write: async (p, text) => {
      await folder(normalizePath(dir));
      const cut = p.lastIndexOf("/");
      if (cut > 0) await folder(full(p.slice(0, cut)));
      await adapter.write(full(p), text);
    },
    remove: async (p) => {
      if (await adapter.exists(full(p))) await adapter.remove(full(p));
    },
  };
}
