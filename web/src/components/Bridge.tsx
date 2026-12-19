"use client";

import { useT } from "./Lang";

const STEPS = [
  { label: "Reserve", d: "M5 11V8a5 5 0 0 1 10 0v3M4 11h12v7H4z" },
  { label: "Pay", d: "M6 14 14 6M7 6h7v7" },
  { label: "Prove", d: "M10 2 17 5v5c0 4-3 7-7 8-4-1-7-4-7-8V5zM7 10l2 2 4-4" },
  { label: "Receive", d: "M14 6 6 14M13 14H6V7" },
];

/** The four planks of the bridge, as tiles: done, current, or still ahead. */
export function Steps({ step }: { step: number }) {
  const cur = Math.min(step, 4);
  const t = useT();
  return (
    <div className="tiles" role="img" aria-label={cur > 3 ? "All four steps done" : `Step ${cur + 1} of 4: ${STEPS[cur].label}`}>
      {STEPS.map((s, i) => (
        <span key={s.label} className={`tile ${i < cur ? "done" : i === cur ? "now" : "later"}`}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={s.d} /></svg>
          {t(s.label)}
        </span>
      ))}
    </div>
  );
}
