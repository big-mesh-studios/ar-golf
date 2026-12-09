/**
 * The PC side of the Android phone camera.
 *
 * The phone runs a one-shot HTTP signalling endpoint. The PC creates a
 * recv-only WebRTC offer, gathers host candidates, posts the offer, applies the
 * answer, and resolves with the remote video stream. Media then flows directly
 * between the two devices; the signalling endpoint is not involved again.
 *
 * This mirrors the validated spike in `tools/webrtc-spike` but is usable by the
 * game without any of the spike's test harness.
 */

import { phoneOfferUrl } from "./phone-address";

const ICE_GATHERING_TIMEOUT_MS = 3000;
const SIGNALLING_TIMEOUT_MS = 15_000;
const VIDEO_TIMEOUT_MS = 12_000;

export class PhoneCameraError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PhoneCameraError";
  }
}

export interface ConnectPhoneOptions {
  /** How long to wait for the phone's HTTP answer, in milliseconds. */
  readonly timeoutMs?: number;
  /** Initial connection-state observer; can be replaced after connecting. */
  readonly onStateChange?: (state: RTCPeerConnectionState) => void;
}

/** A live phone camera peer. Closing it ends the remote track. */
export class PhoneCameraConnection {
  private closed = false;
  onStateChange?: (state: RTCPeerConnectionState) => void;

  constructor(
    readonly peer: RTCPeerConnection,
    readonly stream: MediaStream,
  ) {}

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onStateChange = undefined;
    for (const track of this.stream.getTracks()) track.stop();
    this.peer.close();
  }
}

const waitForIce = (
  peer: RTCPeerConnection,
  timeoutMs: number,
): Promise<void> =>
  new Promise((resolve) => {
    if (peer.iceGatheringState === "complete") {
      resolve();
      return;
    }

    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = (): void => {
      if (peer.iceGatheringState === "complete") finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    peer.addEventListener("icegatheringstatechange", check);
  });

const waitForVideo = (
  stream: Promise<MediaStream>,
  timeoutMs: number,
): Promise<MediaStream> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new PhoneCameraError(
          "The phone connected but did not send a video track. Make sure the app's camera is running.",
        ),
      );
    }, timeoutMs);

    stream.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

/**
 * Connects to an Android phone showing a URL like `http://192.168.1.42:8765`.
 */
export const connectPhoneCamera = async (
  baseUrl: string,
  options: ConnectPhoneOptions = {},
): Promise<PhoneCameraConnection> => {
  if (typeof RTCPeerConnection === "undefined") {
    throw new PhoneCameraError("WebRTC is not available in this browser.");
  }

  const peer = new RTCPeerConnection({ iceServers: [] });
  const closePeer = (): void => {
    try {
      peer.close();
    } catch {
      // Ignore close races while reporting the original failure.
    }
  };

  let connection: PhoneCameraConnection | undefined;
  let streamSettled = false;
  let resolveStream!: (stream: MediaStream) => void;
  let rejectStream!: (error: Error) => void;
  const streamPromise = new Promise<MediaStream>((resolve, reject) => {
    resolveStream = resolve;
    rejectStream = reject;
  });

  const failStream = (message: string): void => {
    if (streamSettled) return;
    streamSettled = true;
    rejectStream(new PhoneCameraError(message));
  };

  peer.onconnectionstatechange = () => {
    const state = peer.connectionState;
    connection?.onStateChange?.(state);
    if (!streamSettled && (state === "failed" || state === "closed")) {
      failStream("The phone camera connection failed before video arrived.");
    }
  };

  peer.ontrack = (event) => {
    if (event.track.kind !== "video" || streamSettled) return;
    streamSettled = true;
    const stream = event.streams[0] ?? new MediaStream([event.track]);
    resolveStream(stream);
  };

  try {
    peer.addTransceiver("video", { direction: "recvonly" });
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await waitForIce(peer, ICE_GATHERING_TIMEOUT_MS);

    const localDescription = peer.localDescription;
    if (localDescription === null) {
      throw new PhoneCameraError("The PC could not create a WebRTC offer.");
    }

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      options.timeoutMs ?? SIGNALLING_TIMEOUT_MS,
    );

    let response: Response;
    try {
      response = await fetch(phoneOfferUrl(baseUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: localDescription.type,
          sdp: localDescription.sdp,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new PhoneCameraError(
          "The phone did not answer in time. Check the URL and that both devices are on the same Wi-Fi.",
        );
      }
      throw new PhoneCameraError(
        "Could not reach the phone. Check the IP/port and that both devices are on the same Wi-Fi.",
        { cause: error },
      );
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      let detail = body;
      try {
        const parsed = JSON.parse(body) as { error?: unknown };
        if (typeof parsed.error === "string") detail = parsed.error;
      } catch {
        // Keep the raw body.
      }
      throw new PhoneCameraError(
        `The phone rejected the camera offer (HTTP ${response.status})${
          detail !== "" ? `: ${detail}` : ""
        }.`,
      );
    }

    const answer = (await response.json().catch(() => undefined)) as
      { type?: unknown; sdp?: unknown } | undefined;
    if (
      answer === undefined ||
      answer.type !== "answer" ||
      typeof answer.sdp !== "string"
    ) {
      throw new PhoneCameraError(
        "The phone returned an invalid WebRTC answer.",
      );
    }

    await peer.setRemoteDescription({ type: "answer", sdp: answer.sdp });
    const stream = await waitForVideo(streamPromise, VIDEO_TIMEOUT_MS);

    if (
      peer.connectionState === "failed" ||
      peer.connectionState === "closed"
    ) {
      throw new PhoneCameraError(
        "The phone camera connection dropped before video arrived.",
      );
    }

    connection = new PhoneCameraConnection(peer, stream);
    connection.onStateChange = options.onStateChange;
    return connection;
  } catch (error) {
    closePeer();
    throw error instanceof PhoneCameraError
      ? error
      : new PhoneCameraError(
          error instanceof Error ? error.message : String(error),
          { cause: error },
        );
  }
};
