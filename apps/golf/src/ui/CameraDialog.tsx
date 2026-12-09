import { createSignal } from "solid-js";
import { normalizePhoneUrl } from "../camera/phone-address";
import type { PhoneTransport } from "../camera/phone-camera";
import { hud } from "./state";
import styles from "./hud.module.css";

export interface CameraDialogProps {
  readonly onClose: () => void;
  readonly onConnectPhone: (url: string, transport: PhoneTransport) => void;
  readonly onLocalCamera: () => void;
  readonly onSimulated: () => void;
}

const STORAGE_KEY = "ar-golf.phoneUrl";

const readStoredUrl = (): string => {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
};

const storeUrl = (url: string): void => {
  try {
    localStorage.setItem(STORAGE_KEY, url);
  } catch {
    // Private mode or a locked-down storage policy; the URL still works for
    // this session.
  }
};

export function CameraDialog(props: CameraDialogProps) {
  const [url, setUrl] = createSignal(readStoredUrl());
  const [error, setError] = createSignal<string | undefined>();

  const connect = (transport: PhoneTransport): void => {
    const normalized = normalizePhoneUrl(url());
    if (normalized === undefined) {
      setError(
        "Enter the phone URL shown by the app, e.g. http://192.168.1.42:8765.",
      );
      return;
    }
    storeUrl(normalized);
    setError(undefined);
    props.onConnectPhone(normalized, transport);
    props.onClose();
  };

  return (
    <div
      class={styles.modalBackdrop}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        class={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="camera-dialog-title"
      >
        <div class={styles.modalHead}>
          <div>
            <span class={styles.kicker}>Camera source</span>
            <h2 id="camera-dialog-title" class={styles.modalTitle}>
              Connect a camera
            </h2>
          </div>
          <button
            class={styles.modalClose}
            onClick={props.onClose}
            aria-label="Close camera dialog"
          >
            ×
          </button>
        </div>

        <p class={styles.modalHint}>
          On the phone, open <strong>AR Golf Phone Cam</strong>, tap{" "}
          <strong>Start camera</strong>, and enter the URL it shows. Both
          devices must be on the same Wi-Fi. WebRTC is fastest; if it stays on{" "}
          <em>connecting</em>, use the JPEG fallback.
        </p>

        <form
          class={styles.modalForm}
          onSubmit={(event) => {
            event.preventDefault();
            connect("webrtc");
          }}
        >
          <label class={styles.modalLabel} for="phone-camera-url">
            Phone camera URL
          </label>
          <input
            id="phone-camera-url"
            class={styles.modalInput}
            value={url()}
            onInput={(event) => setUrl(event.currentTarget.value)}
            placeholder="http://192.168.1.42:8765"
            autocomplete="off"
            spellcheck={false}
          />
          {error() !== undefined && <p class={styles.modalError}>{error()}</p>}
          <div class={styles.modalConnectRow}>
            <button class={styles.modalPrimary} type="submit">
              Connect WebRTC
            </button>
            <button
              class={styles.action}
              type="button"
              onClick={() => connect("jpeg")}
            >
              JPEG fallback
            </button>
          </div>
        </form>

        <div class={styles.modalStatus}>{hud().mirageMessage}</div>

        <div class={styles.modalActions}>
          <button
            class={styles.action}
            onClick={() => {
              props.onLocalCamera();
              props.onClose();
            }}
          >
            Use this PC's webcam
          </button>
          <button
            class={styles.action}
            onClick={() => {
              props.onSimulated();
              props.onClose();
            }}
          >
            Simulated demo
          </button>
        </div>
      </div>
    </div>
  );
}
