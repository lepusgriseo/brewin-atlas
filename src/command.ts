// Building the command line. No Obsidian imports, so this stays unit-testable.
//
// Kept apart from runner.ts for the same reason frontmatter.ts is kept apart from the
// Atlas's store: the `obsidian` package has no runtime entry point, so anything a test
// loads must not import it. That matters more than usual here, because the property
// worth testing is a safety one.

export interface RunRequest {
  start: string;
  end: string;
  topics: string[];
  maxArticles: number;
  outputDir: string;
  extraArgs: string[];
}

/**
 * Build the argument list for one run.
 *
 * Returns an array, and the caller passes it to `spawn` as an array. That is the whole
 * defence against a topic like `"; rm -rf ~; echo "` — as one shell string it would be
 * three commands, and as an argv entry it is a search term that finds nothing.
 */
export function buildArgs(entryPath: string, request: RunRequest): string[] {
  const args = [
    entryPath,
    "--start",
    request.start,
    "--end",
    request.end,
    "--output-dir",
    request.outputDir,
    "--max-articles",
    String(request.maxArticles),
  ];
  // Omitted entirely when empty, so the script falls back to its config.yaml topics.
  if (request.topics.length > 0) {
    args.push("--topics", ...request.topics);
  }
  args.push(...request.extraArgs);
  return args;
}

/** Render a command line for display only. Never used to build the actual call. */
export function displayCommand(python: string, args: string[]): string {
  const quote = (arg: string) => (/[\s"']/.test(arg) ? JSON.stringify(arg) : arg);
  return [python, ...args].map(quote).join(" ");
}
