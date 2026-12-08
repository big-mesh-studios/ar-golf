import { hud } from "./state";
import styles from "./hud.module.css";

/** Full-screen bake progress. The level worker feeds every phase into the HUD. */
export function LoadingScreen() {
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

        <p class={styles.loadingHint}>
          Every chunk and every LOD is baked once, off the main thread. There is
          no runtime meshing: the loading bar is the entire course being built.
        </p>
      </div>
    </div>
  );
}
