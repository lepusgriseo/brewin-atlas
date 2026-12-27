// Building the command line. No Obsidian imports, so this stays unit-testable.
//
// Kept apart from runner.ts for the same reason frontmatter.ts is kept apart from the
// Atlas's store: the `obsidian` package has no runtime entry point, so anything a test
// loads must not import it. That matters more than usual here, because the property
// worth testing is a safety one.

export interface RunRequest {
  /** From a feed preset; all empty without one. */
  preset: string;
  feeds: { name: string; url: string }[];
  /** Words an item from a feed or Current events must have. */
  terms: string[];
  /** …and one of these as well. */
  within: string[];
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
    args.push("--topics", ...request.topics.filter((t) => !t.startsWith("-")));
  }
  // Joined with "=", so that a name starting with "-" is still a value.
  if (request.preset) args.push(`--preset=${request.preset}`);
  for (const f of request.feeds) args.push(`--feed=${f.name}|${f.url}`);
  // A word starting with "-" would be read as an option, and these boxes can be typed in.
  const words = (list: string[]) => list.filter((w) => !w.startsWith("-"));
  if (words(request.terms).length) args.push("--terms", ...words(request.terms));
  if (words(request.within).length) args.push("--also", ...words(request.within));
  args.push(...request.extraArgs);
  return args;
}

/** Render a command line for display only. Never used to build the actual call. */
export function displayCommand(python: string, args: string[]): string {
  const quote = (arg: string) => (/[\s"']/.test(arg) ? JSON.stringify(arg) : arg);
  return [python, ...args].map(quote).join(" ");
}
