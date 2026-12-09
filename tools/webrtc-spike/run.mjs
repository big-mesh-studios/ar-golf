/**
 * WebRTC spike runner.
 *
 * Launches two independent headless Chromium instances:
 *  - "phone": draws a synthetic camera into a canvas and answers the WebRTC
 *    offer with that canvas stream.
 *  - "PC": creates a recvonly offer, gets the answer through the phone-style
 *    HTTP signalling endpoint, receives the video track, and measures:
 *      * connection setup time and first frame
 *      * received resolution / frames / bytes / codec
 *      * end-to-end latency using a Date.now() barcode in the video
 *      * whether the existing skin-blob detector sees the hand
 *
 * It also reports whether ICE used mDNS `.local` candidates, which is the main
 * LAN risk for Android WebRTC.
 */

import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { startServer } from "./server.mjs";

const CHROME =
  process.env.CHROME ?? "/data/data/com.termux/files/usr/bin/chromium-browser";
const PROFILE_ROOT =
  "/data/data/com.termux/files/usr/tmp/opencode/webrtc-spike";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const waitForDevTools = async (port, timeoutMs = 15_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const version = await (
        await fetch(`http://127.0.0.1:${port}/json/version`)
      ).json();
      if (version["Browser"]) return version;
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error(`Chromium on ${port} did not expose DevTools`);
};

const launch = (name, port, extraArgs) => {
  const profile = `${PROFILE_ROOT}/${name}-${port}`;
  const child = spawn(
    CHROME,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--autoplay-policy=no-user-gesture-required",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      ...extraArgs,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore"] },
  );
  return { child, profile };
};

const createPage = async (port, url) => {
  const response = await fetch(
    `http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`,
    { method: "PUT" },
  );
  if (!response.ok) {
    throw new Error(`could not create page: HTTP ${response.status}`);
  }
  return response.json();
};

const connect = async (webSocketDebuggerUrl) => {
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });

  let nextId = 1;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id === undefined) return;
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  };

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression) => {
    const reply = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (reply.result?.exceptionDetails) {
      return {
        __exception: JSON.stringify(reply.result.exceptionDetails),
      };
    }
    return reply.result?.result?.value;
  };

  await send("Runtime.enable");
  return { evaluate, close: () => socket.close() };
};

const runVariant = async (name, extraArgs, index) => {
  const serverPort = 9444 + index * 10;
  const phonePort = 9451 + index * 10;
  const pcPort = 9452 + index * 10;

  await rm(`${PROFILE_ROOT}/${name}-phone-${phonePort}`, {
    recursive: true,
    force: true,
  });
  await rm(`${PROFILE_ROOT}/${name}-pc-${pcPort}`, {
    recursive: true,
    force: true,
  });

  const signal = await startServer(serverPort);
  const phoneBrowser = launch(`${name}-phone`, phonePort, extraArgs);
  const pcBrowser = launch(`${name}-pc`, pcPort, extraArgs);

  let phoneCdp;
  let pcCdp;
  let result;

  try {
    await Promise.all([waitForDevTools(phonePort), waitForDevTools(pcPort)]);

    const phonePage = await createPage(
      phonePort,
      `http://127.0.0.1:${serverPort}/phone`,
    );
    phoneCdp = await connect(phonePage.webSocketDebuggerUrl);

    let phoneReady = false;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      await sleep(200);
      phoneReady =
        (await phoneCdp.evaluate("Boolean(window.__phoneReady)")) === true;
      if (phoneReady) break;
    }
    if (!phoneReady) {
      throw new Error("the fake phone page never became ready");
    }

    const pcPage = await createPage(
      pcPort,
      `http://localhost:${serverPort}/pc?signal=${encodeURIComponent(
        `http://127.0.0.1:${serverPort}`,
      )}`,
    );
    pcCdp = await connect(pcPage.webSocketDebuggerUrl);

    for (let attempt = 0; attempt < 120; attempt += 1) {
      await sleep(500);
      result = await pcCdp.evaluate("window.__result ?? null");
      if (result !== null && result !== undefined) break;
    }

    if (result === null || result === undefined) {
      result = {
        ok: false,
        error: "timed out waiting for window.__result",
        pcLog: await pcCdp.evaluate("window.__pcLog ?? []"),
        phoneLog: await phoneCdp.evaluate("window.__phoneLog ?? []"),
        health: await (
          await fetch(`http://127.0.0.1:${serverPort}/health`)
        ).json(),
      };
    } else {
      result.phone = await phoneCdp.evaluate("window.__phoneResult ?? null");
      result.health = await (
        await fetch(`http://127.0.0.1:${serverPort}/health`)
      ).json();
    }
  } finally {
    pcCdp?.close();
    phoneCdp?.close();
    phoneBrowser.child.kill("SIGKILL");
    pcBrowser.child.kill("SIGKILL");
    await signal.close();
    await sleep(300);
  }

  return result;
};

const variants = [
  ["default", []],
  ["no-mdns", ["--disable-features=WebRtcHideLocalIpsWithMdns"]],
  [
    "loopback",
    [
      "--disable-features=WebRtcHideLocalIpsWithMdns",
      "--allow-loopback-in-peer-connection",
    ],
  ],
];

const only = process.argv[2];
for (const [index, [name, extraArgs]] of variants.entries()) {
  if (only !== undefined && only !== name) continue;
  console.log(`\n=== WebRTC spike: ${name} ===`);
  const started = Date.now();
  try {
    const result = await runVariant(name, extraArgs, index);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.log(
      JSON.stringify(
        { ok: false, error: String(error?.stack ?? error) },
        null,
        2,
      ),
    );
  }
  console.log(`elapsed ${Date.now() - started} ms`);
}
