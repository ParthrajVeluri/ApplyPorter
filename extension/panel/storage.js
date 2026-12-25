// The profile and its files, for the panel. The work is done in shared/files.js, which the portal uses too.
import { setUp } from "../shared/files.js";

setUp({ session: chrome.storage.session });
export * from "../shared/files.js";
