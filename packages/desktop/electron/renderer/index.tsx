import { createIpcTransport, createPraxisClient } from "@praxis/client";
import { mountPraxisApp } from "@praxis/ui";
import { createRemoteTransport } from "./remote.js";

// Electron's preload exposes `window.praxis`; a plain browser has no bridge.
const transport = window.praxis ? createIpcTransport(window.praxis) : createRemoteTransport();
const client = createPraxisClient(transport);

const root = document.getElementById("root");
if (!root) {
  throw new Error("Could not find #root element");
}

mountPraxisApp(root, { client });
