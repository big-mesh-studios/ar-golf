import { For, Show } from "solid-js";
import { formatToPar, type RoundSnapshot } from "@ar-golf/engine";
import styles from "./hud.module.css";

export interface ScorecardProps {
  readonly snapshot: RoundSnapshot | null;
  readonly title?: string;
}

/** A compact broadcast scorecard: one row per player, one column per hole. */
export function Scorecard(props: ScorecardProps) {
  return (
    <div class={styles.scorecard}>
      <div class={styles.scoreTitle}>
        <span>{props.title ?? "Scorecard"}</span>
        <Show when={props.snapshot}>
          {(snapshot) => (
            <span>
              {snapshot().holeCount} holes · {formatToPar(snapshot().toPar)}
            </span>
          )}
        </Show>
      </div>
      <Show
        when={props.snapshot}
        fallback={
          <table class={styles.table}>
            <tbody>
              <tr>
                <td>Waiting for the first tee shot…</td>
              </tr>
            </tbody>
          </table>
        }
      >
        {(snapshot) => (
          <table class={styles.table}>
            <thead>
              <tr>
                <th>Player</th>
                <For each={Array.from({ length: snapshot().holeCount })}>
                  {(_, index) => <th>{index() + 1}</th>}
                </For>
                <th>Tot</th>
                <th>+/−</th>
              </tr>
            </thead>
            <tbody>
              <For each={snapshot().rows}>
                {(row, index) => (
                  <tr
                    class={{
                      [styles.rowActive]: snapshot().active === index(),
                    }}
                  >
                    <td>
                      <span class={styles.playerCell}>
                        <span
                          class={styles.colourDot}
                          style={{ "background-color": row.colour }}
                        />
                        {row.name}
                      </span>
                    </td>
                    <For each={row.holes}>
                      {(value) => <td>{value === null ? "·" : value}</td>}
                    </For>
                    <td class={styles.totalCell}>{row.total}</td>
                    <td class={styles.toPar}>{formatToPar(row.toPar)}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        )}
      </Show>
    </div>
  );
}
