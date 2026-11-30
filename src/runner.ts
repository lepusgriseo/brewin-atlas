// Running the article_digest script from inside Obsidian.
//
// This is the one place the plugin starts a process. Two rules govern it.
//
// It is spawned with an argument array, never a shell string: topics come from a text
// box, and a shell string would make `; rm -rf ~` a working topic.
//
// And it is desktop-only at runtime rather than in the manifest. `child_process` does
// not exist in the mobile app, so the import is lazy and guarded; the plugin still
// loads on mobile, with this one feature reporting why it is unavailable rather than
// the whole dashboard failing.

import { FileSystemAdapter, Platform, Vault } from "obsidian";

import { RunRequest, buildArgs, displayCommand } from "./command";

export type { RunRequest } from "./command";
export { buildArgs } from "./command";

export interface RunHandle {
  /** Ask the process to stop. Notes already written are kept; the script saves as it goes. */
  cancel: () => void;
}

export type LogLevel = "out" | "err" | "meta";

export interface RunCallbacks {
  onLine: (line: string, level: LogLevel) => void;
  onExit: (code: number | null) => void;
}

/** The Node modules the runner uses. Only the desktop app has them. */
export interface DesktopNode {
  fs: typeof import("fs");
  path: typeof import("path");
  spawn: typeof import("child_process").spawn;
}

/** Node's modules on the desktop app; null on mobile, or in a build with Node switched off. */
export function desktopNode(): DesktopNode | null {
  if (Platform.isDesktopApp) {
    try {
      return {
        fs: require("fs") as typeof import("fs"),
        path: require("path") as typeof import("path"),
        spawn: (require("child_process") as typeof import("child_process")).spawn,
      };
    } catch {
      return null;
    }
  }
  return null;
}

/** Why the runner cannot start, or null when it can. */
export function unavailableReason(): string | null {
  if (!Platform.isDesktopApp) {
    return "Running a script needs the desktop app; the mobile app has no way to start a process.";
  }
  return desktopNode() ? null : "This build of Obsidian does not expose Node, so the script cannot be started.";
}

/** Absolute path to the vault, or null when the vault is not on a real filesystem. */
export function vaultPath(vault: Vault): string | null {
  const adapter = vault.adapter;
  return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null;
}

/**
 * Find the interpreter to use.
 *
 * Prefers the script's own virtualenv, because the dependencies were installed into
 * it and a bare `python3` almost certainly cannot import feedparser. Falls back to
 * whatever `python3` is on PATH so a missing venv produces a real error message from
 * Python rather than a silent nothing.
 */
export function resolvePython(scriptDir: string, configured: string): { path: string; fromVenv: boolean } {
  const node = desktopNode();
  if (!node) return { path: "python3", fromVenv: false };
  const { path, fs } = node;

  if (configured && configured.trim()) {
    const explicit = path.isAbsolute(configured) ? configured : path.join(scriptDir, configured);
    if (fs.existsSync(explicit)) return { path: explicit, fromVenv: true };
  }

  for (const candidate of [
    path.join(scriptDir, ".venv", "bin", "python"),
    path.join(scriptDir, ".venv", "Scripts", "python.exe"),
  ]) {
    if (fs.existsSync(candidate)) return { path: candidate, fromVenv: true };
  }

  return { path: Platform.isWin ? "python" : "python3", fromVenv: false };
}

export interface PreflightResult {
  ok: boolean;
  scriptDir: string;
  entryPath: string;
  python: string;
  fromVenv: boolean;
  problem?: string;
}

/** Check everything the run needs before starting, so failures are explained up front. */
export function preflight(vault: Vault, folder: string, entry: string, configuredPython: string): PreflightResult {
  const blank: PreflightResult = { ok: false, scriptDir: "", entryPath: "", python: "", fromVenv: false };

  const base = vaultPath(vault);
  if (!base) return { ...blank, problem: "This vault is not stored on a normal filesystem." };

  const node = desktopNode();
  if (!node) return { ...blank, problem: "Running a script needs the desktop app." };
  const { path, fs } = node;

  const scriptDir = path.join(base, folder);
  if (!fs.existsSync(scriptDir)) {
    return { ...blank, problem: `No folder at ${folder}. Check the path in settings.` };
  }

  const entryPath = path.join(scriptDir, entry);
  if (!fs.existsSync(entryPath)) {
    return { ...blank, scriptDir, problem: `${entry} is not in ${folder}.` };
  }

  const python = resolvePython(scriptDir, configuredPython);
  return { ok: true, scriptDir, entryPath, python: python.path, fromVenv: python.fromVenv };
}

/**
 * Start the script, streaming its output line by line.
 *
 * Returns a handle rather than a promise because the caller wants to show progress
 * and offer a stop button, not await a result.
 */
export function runDigest(
  preflightResult: PreflightResult,
  request: RunRequest,
  callbacks: RunCallbacks
): RunHandle {
  const node = desktopNode();
  if (!node) {
    callbacks.onLine("Running a script needs the desktop app.", "err");
    callbacks.onExit(null);
    return { cancel: () => {} };
  }
  const { spawn } = node;

  const args = buildArgs(preflightResult.entryPath, request);
  callbacks.onLine(displayCommand(preflightResult.python, args), "meta");
  if (!preflightResult.fromVenv) {
    callbacks.onLine(
      "No virtualenv found; using the system Python. If imports fail, run: python -m venv .venv && .venv/bin/pip install -r requirements.txt",
      "meta"
    );
  }

  const child = spawn(preflightResult.python, args, {
    cwd: preflightResult.scriptDir,
    // Unbuffered, so progress appears as it happens rather than in one burst at the end.
    env: { ...process.env, PYTHONUNBUFFERED: "1" },
  });

  const pump = (stream: NodeJS.ReadableStream, level: LogLevel) => {
    let buffer = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      // The last element is a partial line; hold it until more arrives.
      buffer = lines.pop() ?? "";
      for (const line of lines) if (line.trim()) callbacks.onLine(line, level);
    });
    stream.on("end", () => {
      if (buffer.trim()) callbacks.onLine(buffer, level);
    });
  };

  if (child.stdout) pump(child.stdout, "out");
  // The script logs to stderr by design, so this is progress rather than failure.
  if (child.stderr) pump(child.stderr, "err");

  child.on("error", (error: Error) => {
    callbacks.onLine(`Could not start the script: ${error.message}`, "err");
    callbacks.onExit(null);
  });
  child.on("close", (code: number | null) => callbacks.onExit(code));

  return {
    cancel: () => {
      child.kill("SIGTERM");
      callbacks.onLine("Stopping. Notes already written are kept.", "meta");
    },
  };
}

