const STEPS = ["Reserve", "Pay", "Prove", "Receive"];

/** The titian: one plank per step, laid as each step completes. */
export function Bridge({ step, fiat }: { step: number; fiat: string }) {
  const cur = Math.min(step, 3);
  return (
    <div className="bridge" role="img" aria-label={step > 3 ? "All four steps done" : `Step ${cur + 1} of 4: ${STEPS[cur]}`}>
      <span className="bank">Your bank ({fiat})</span>
      <div>
        <div className="planks">
          {STEPS.map((s, i) => (
            <span key={s} className={`plank ${i < step ? "on" : i === step ? "now" : ""}`} />
          ))}
        </div>
        <div className="plank-labels">
          {STEPS.map((s, i) => (
            <span key={s} className={i === step ? "cur" : ""}>{s}</span>
          ))}
        </div>
      </div>
      <span className="bank">USDC in your wallet</span>
    </div>
  );
}
