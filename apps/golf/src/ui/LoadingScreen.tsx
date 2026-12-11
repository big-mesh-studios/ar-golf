import { Show } from "solid-js";
import { hud } from "./state";
import styles from "./hud.module.css";

/**
 * Full-screen bake progress. The level worker feeds every phase into the HUD;
 * once the course is baked the screen waits for a real click, which is also the
 * gesture browsers require before audio can play.
 */
export function LoadingScreen(props: { onStart: () => void }) {
  const percent = () => Math.round(hud().loadingProgress * 100);

  return (
    <div class={styles.loading}>
      <div class={styles.loadingInner}>
        <span class={styles.loadingBadge}>
          <span class={styles.spinner} />
          Fairway Mirage
        </span>
        <h1 class={styles.loadingTitle}>Mirage Links</h1>
        <p class={styles.loadingSub}>
          Three holes, hilly Perlin terrain, and a webcam swing.
        </p>

        <div
          class={styles.loadingBar}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent()}
        >
          <div
            class={styles.loadingFill}
            style={{ width: `${hud().loadingProgress * 100}%` }}
          />
        </div>
        <div class={styles.loadingMeta}>
          <span>{hud().loadingPhase}</span>
          <span class={styles.loadingPercent}>{percent()}%</span>
        </div>
        <div class={styles.loadingMeta}>
          <span>{hud().loadingDetail}</span>
        </div>

        <Show when={hud().ready}>
          <div class={styles.loadingActions}>
            <button
              type="button"
              class={styles.startButton}
              onClick={props.onStart}
            >
              Start round
            </button>
            <span class={styles.startHint}>
              Sound, commentary, and the crowd start on your first click.
            </span>
          </div>
        </Show>

        <p class={styles.loadingHint}>
          Every chunk and every LOD is baked once, off the main thread. There is
          no runtime meshing: the loading bar is the entire course being built.
        </p>
      </div>
    </div>
  );
}
