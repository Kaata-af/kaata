export type OnboardingStep = "language" | "calendar" | "auth" | "profile" | "kaata" | "done";
export type InitialRoute =
  | "index"
  | "onboarding/restore"
  | "onboarding/auth"
  | "onboarding/profile"
  | "onboarding/kaata"
  | "onboarding/calendar"
  | "onboarding/language";

export function parseOnboardingStep(raw: string | null): OnboardingStep | null {
  return raw === "language" ||
    raw === "calendar" ||
    raw === "auth" ||
    raw === "profile" ||
    raw === "kaata" ||
    raw === "done"
    ? raw
    : null;
}

/** Resume existing setup/restore before applying the fresh-install sequence. */
export function pickInitialRoute(args: {
  hasOnboarded: boolean;
  onboardingStep: OnboardingStep | null;
  /** Legacy field name: true for recognized Dari or Pashto devices. */
  deviceIsPersian: boolean;
  accountId: string | null;
  restoreAccountId?: string | null;
  cancelledDeletionAccountId?: string | null;
}): InitialRoute {
  // Recovery can create a self row before the first book is complete.
  if (
    args.accountId &&
    (args.restoreAccountId === args.accountId || args.cancelledDeletionAccountId === args.accountId)
  )
    return "onboarding/restore";
  if (args.hasOnboarded) return "index";
  // Older installs can be interrupted before recording a restore marker.
  // A previous choice to skip recovery cannot stand in for a completed check.
  if (args.accountId && (args.onboardingStep === "profile" || args.onboardingStep === "auth")) {
    return "onboarding/restore";
  }
  if (args.onboardingStep === "auth") return "onboarding/auth";
  if (args.onboardingStep === "profile") return "onboarding/profile";
  if (args.onboardingStep === "kaata") return "onboarding/kaata";
  if (args.onboardingStep === "calendar") return "onboarding/calendar";
  if (args.onboardingStep === "language") return "onboarding/language";
  // A stale 'done' without a self row is still a fresh setup. Dari/Pashto devices
  // already have the right language, but everyone gets to choose their dates.
  return args.deviceIsPersian ? "onboarding/calendar" : "onboarding/language";
}
