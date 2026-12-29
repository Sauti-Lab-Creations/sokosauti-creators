// What Settings' Change password shows when the save fails.
import { resetProblem } from "@/components/auth/authErrors";
import { t as authT } from "@/components/auth/copy";
import { kindSentence } from "@/lib/userFacingError";

/**
 * A failed password change in the page's own words (user-safe-errors C35): the reset page's
 * classifier reads the sign-in service's answer, whose English never reaches the toast.
 */
export function passwordChangeError(error: unknown): string {
  switch (resetProblem(error)) {
    case "same":
      return authT("pw.same");
    case "weak":
      return authT("pw.weak");
    case "expired":
      return kindSentence("session");
    case "network":
      return kindSentence("network");
    default:
      return "We couldn't change your password. Try again.";
  }
}
