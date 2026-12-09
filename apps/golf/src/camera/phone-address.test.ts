// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  normalizePhoneUrl,
  phoneOfferUrl,
  phoneWebSocketUrl,
} from "./phone-address";

describe("normalizePhoneUrl", () => {
  it("adds the default scheme and port to a bare IP", () => {
    expect(normalizePhoneUrl("192.168.1.42")).toBe("http://192.168.1.42:8765");
  });

  it("keeps an explicit port", () => {
    expect(normalizePhoneUrl("192.168.1.42:9000")).toBe(
      "http://192.168.1.42:9000",
    );
  });

  it("accepts a full URL and strips the path", () => {
    expect(normalizePhoneUrl("http://192.168.1.42:8765/")).toBe(
      "http://192.168.1.42:8765",
    );
    expect(normalizePhoneUrl("http://192.168.1.42:8765/offer")).toBe(
      "http://192.168.1.42:8765",
    );
  });

  it("keeps HTTPS without inventing a port", () => {
    expect(normalizePhoneUrl("https://phone.local")).toBe(
      "https://phone.local",
    );
  });

  it("rejects empty, websocket and malformed inputs", () => {
    expect(normalizePhoneUrl("")).toBeUndefined();
    expect(normalizePhoneUrl("   ")).toBeUndefined();
    expect(normalizePhoneUrl("ws://192.168.1.42:8765")).toBeUndefined();
    expect(normalizePhoneUrl("ftp://192.168.1.42")).toBeUndefined();
    expect(normalizePhoneUrl("http://")).toBeUndefined();
  });

  it("builds the offer endpoint", () => {
    expect(phoneOfferUrl("http://192.168.1.42:8765")).toBe(
      "http://192.168.1.42:8765/offer",
    );
  });

  it("builds the JPEG fallback WebSocket URL on the next port", () => {
    expect(phoneWebSocketUrl("http://192.168.1.42:8765")).toBe(
      "ws://192.168.1.42:8766/camera",
    );
    expect(phoneWebSocketUrl("https://phone.local")).toBe(
      "wss://phone.local:444/camera",
    );
  });
});
