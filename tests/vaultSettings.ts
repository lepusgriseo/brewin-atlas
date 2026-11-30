// The settings of the vault these behaviour tests were written against. The plugin's own defaults are
// generic (a new vault has no 05_Resources or Dictionary), but the graph fixtures here are cut from
// that vault, and the hub penalties and exclusions are what make their routes come out the way they do.
import { CONNECTIONS_DEFAULTS, ConnectionsSettings } from "../src/connections/settings";
import { PathOptions } from "../src/connections/types";
import { WORLD_PATH_DEFAULTS } from "../src/settings";

export const VAULT_CONNECTIONS: ConnectionsSettings = {
  ...CONNECTIONS_DEFAULTS,
  excludedFolders: ["_Archive", "_Template", "06_Attachments", "00_Systems/AI Prompts", "00_Systems/Scripts/article_digest"],
  excludedHubNotes: ["Days", "Weeks", "05_Resources", "Dictionary", "Books", "Films", "People", "Home"],
};

export const VAULT_WORLD_PATH: PathOptions = {
  ...WORLD_PATH_DEFAULTS,
  excludedHubNotes: ["05_Resources", "Business and Finance", "Companies", "Countries", "Dictionary", "Languages and Linguistics"],
};
