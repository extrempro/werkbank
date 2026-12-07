/** Fortschritt eines Assistenten: nummerierte Schritte, der aktuelle hervorgehoben. */
export function WizardSteps({ steps, current }: { steps: readonly string[]; current: number }) {
  return (
    <ol className="wizard-steps" aria-label="Schritte">
      {steps.map((step, index) => (
        <li
          key={step}
          className={
            index === current
              ? "wizard-step is-current"
              : index < current
                ? "wizard-step is-done"
                : "wizard-step"
          }
          aria-current={index === current ? "step" : undefined}
        >
          <span className="wizard-step-number" aria-hidden="true">
            {index + 1}
          </span>
          <span className="wizard-step-label">{step}</span>
        </li>
      ))}
    </ol>
  );
}
