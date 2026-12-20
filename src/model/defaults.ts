// Defaults for the historical audit's judgment-consistency model, in a module with no Node imports
// so the web app can describe the model with the numbers the command-line audit actually uses.

export const JUDGMENT_DEFAULTS = {
  /** Flag a decision when the model gave it probability below this. */
  alpha: 0.05,
  /** Minimum comparable cases before the model may flag. */
  minSupport: 30,
  /** Folds for out-of-fold scoring: each decision is scored by a model fitted without it. */
  folds: 5,
  /** L2 penalty on every weight but the intercept. */
  l2: 1.0,
} as const;
