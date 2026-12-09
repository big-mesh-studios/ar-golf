/**
 * WebRTC spike signalling server.
 *
 * This stands in for the phone app's tiny HTTP signalling endpoint. The PC
 * posts an SDP offer to /offer and gets an SDP answer back. A second browser
 * page (the fake phone) long-polls /phone/offer, creates the answer with a
 * canvas camera track, and posts it to /phone/answer.
 *
 * No WebSocket library, no dependencies: long polling is enough for the
 * one-off non-trickle ICE exchange this spike measures.
 */

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "600",
};

const readJson = (request) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
  });

const send = (response, status, body, contentType = "application/json") => {
  const payload = typeof body === "string" ? body : JSON.stringify(body ?? {});
  response.writeHead(status, {
    ...CORS,
    "content-type": `${contentType}; charset=utf-8`,
    "cache-control": "no-store",
  });
  response.end(payload);
};

export const startServer = (port = 9444) => {
  let pendingOffer;
  let pendingAnswer;
  let phoneWaiter;
  let pcWaiter;
  let phonePolls = 0;
  let offers = 0;

  const giveOfferToPhone = (offer) => {
    if (phoneWaiter) {
      const resolve = phoneWaiter;
      phoneWaiter = undefined;
      resolve(offer);
    } else {
      pendingOffer = offer;
    }
  };

  const giveAnswerToPc = (answer) => {
    if (pcWaiter) {
      const resolve = pcWaiter;
      pcWaiter = undefined;
      resolve(answer);
    } else {
      pendingAnswer = answer;
    }
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host}`);

    try {
      if (request.method === "OPTIONS") {
        response.writeHead(204, CORS);
        response.end();
        return;
      }

      if (request.method === "GET" && url.pathname === "/") {
        send(
          response,
          200,
          `<!doctype html><meta charset="utf-8"><title>WebRTC spike</title>
           <h1>WebRTC spike</h1>
           <p><a href="/phone">fake phone</a> · <a href="/pc?signal=http://127.0.0.1:${port}">PC</a></p>
           <p>Server state: offers=${offers}, phone polls=${phonePolls}</p>`,
          "text/html",
        );
        return;
      }

      if (request.method === "GET" && url.pathname === "/phone") {
        send(
          response,
          200,
          await readFile(join(here, "phone.html"), "utf8"),
          "text/html",
        );
        return;
      }

      if (request.method === "GET" && url.pathname === "/pc") {
        send(
          response,
          200,
          await readFile(join(here, "pc.html"), "utf8"),
          "text/html",
        );
        return;
      }

      if (request.method === "GET" && url.pathname === "/health") {
        send(response, 200, {
          ok: true,
          offers,
          phonePolls,
          pendingOffer: pendingOffer !== undefined,
          phoneWaiting: phoneWaiter !== undefined,
          pcWaiting: pcWaiter !== undefined,
          pendingAnswer: pendingAnswer !== undefined,
        });
        return;
      }

      if (request.method === "POST" && url.pathname === "/offer") {
        const offer = await readJson(request);
        offers += 1;
        console.log(`[signal] pc offer ${offers} (${offer.type})`);
        giveOfferToPhone(offer);

        const answer = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pcWaiter = undefined;
            reject(new Error("phone answer timed out"));
          }, 20_000);
          pcWaiter = (value) => {
            clearTimeout(timer);
            resolve(value);
          };
          if (pendingAnswer !== undefined) {
            const value = pendingAnswer;
            pendingAnswer = undefined;
            clearTimeout(timer);
            pcWaiter = undefined;
            resolve(value);
          }
        });
        console.log("[signal] PC answer relayed");
        send(response, 200, answer);
        return;
      }

      if (request.method === "GET" && url.pathname === "/phone/offer") {
        phonePolls += 1;
        if (pendingOffer !== undefined) {
          const offer = pendingOffer;
          pendingOffer = undefined;
          send(response, 200, offer);
          return;
        }

        const offer = await new Promise((resolve) => {
          const timer = setTimeout(() => {
            phoneWaiter = undefined;
            resolve(undefined);
          }, 20_000);
          phoneWaiter = (value) => {
            clearTimeout(timer);
            resolve(value);
          };
        });
        if (offer === undefined) {
          response.writeHead(204, { ...CORS, "cache-control": "no-store" });
          response.end();
        } else {
          send(response, 200, offer);
        }
        return;
      }

      if (request.method === "POST" && url.pathname === "/phone/answer") {
        const answer = await readJson(request);
        console.log(`[signal] phone answer (${answer.type})`);
        giveAnswerToPc(answer);
        send(response, 200, { ok: true });
        return;
      }

      send(response, 404, { error: "not found" });
    } catch (error) {
      console.error("[signal] request failed", error);
      if (!response.headersSent) {
        send(response, 500, { error: String(error?.message ?? error) });
      } else {
        response.end();
      }
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => {
      console.log(`[signal] listening on http://0.0.0.0:${port}`);
      resolve({
        server,
        port,
        close: () =>
          new Promise((done) => {
            phoneWaiter = undefined;
            pcWaiter = undefined;
            server.close(() => done());
            server.closeAllConnections?.();
          }),
      });
    });
  });
};
