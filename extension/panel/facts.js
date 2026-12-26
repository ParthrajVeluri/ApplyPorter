// The user's facts, for the panel. The work is done in shared/facts.js, which the portal uses too.
import { setUp } from "../shared/files.js";
import { $, notice, say } from "./dom.js";
import { server } from "./server.js";
import "./storage.js";

setUp({ server, say, notice, accessLost: () => { $("reconnect-box").hidden = false; } });
export * from "../shared/facts.js";
