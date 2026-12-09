/**
 * Serves the manual PC test page for the Android spike.
 *
 * The phone app provides the real signalling endpoint; this server only hosts
 * the page. Open http://127.0.0.1:9444/pc and enter the URL shown by the app.
 */

import { startServer } from "./server.mjs";

const port = Number(process.env.PORT ?? 9444);
const signal = await startServer(port);

console.log("");
console.log("Phone WebRTC spike page:");
console.log(`  http://127.0.0.1:${port}/pc`);
console.log("");
console.log("Enter the signalling URL shown by the Android app, for example:");
console.log("  http://192.168.1.42:8765");
console.log("");
console.log("Ctrl-C stops the page server.");

const stop = async () => {
  await signal.close();
  process.exit(0);
};

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
