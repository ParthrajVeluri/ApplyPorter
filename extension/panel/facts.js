// The user's facts, for the panel. The work is done in shared/facts.js, which the portal uses too.
import { setUp } from "../shared/files.js";
import { server } from "./server.js";
import { notice, say, show } from "./state.js";
import "./storage.js";

setUp({ server, say, notice, accessLost: () => show({ reconnect: true }) });
export * from "../shared/facts.js";
