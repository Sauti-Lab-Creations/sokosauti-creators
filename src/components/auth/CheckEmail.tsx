import { RESET_PASSWORD_MIN } from "@/lib/auth/password";
import { AUTH_SENDER, t } from "./copy";
import { rich } from "./rich";
import { Address, AuthTitle, DoneMark, GhostButton, Lede, Steps } from "./parts";

/**
 * "Check your email." after sign-up (`02e-signup-check-email`) or Forgot password
 * (`03d-forgot-sent`): the done mark, where the email went and who sends it (addresses never break
 * mid-word), what to do next, and Back to sign in. Neither names a username, and the forgot one
 * never says whether the address has an account.
 */
export function CheckEmail({
  kind,
  email,
  onBack,
}: {
  kind: "signup" | "forgot";
  email: string;
  onBack: () => void;
}) {
  const addresses = { email: <Address>{email}</Address>, sender: <Address>{AUTH_SENDER}</Address> };
  return (
    <>
      <DoneMark />
      <AuthTitle className="mt-3.5">{t("sent.title")}</AuthTitle>
      {kind === "signup" ? (
        <>
          <Lede>{rich(t("sent.lede"), addresses)}</Lede>
          <Steps
            items={[
              { title: t("sent.1"), sub: t("sent.1sub") },
              { title: t("sent.2"), sub: t("sent.2sub") },
              { title: t("sent.3"), sub: t("sent.3sub") },
            ]}
          />
        </>
      ) : (
        <>
          <Lede>{rich(t("forgot.sent"), addresses)}</Lede>
          <Steps
            items={[
              { title: t("forgot.s1"), sub: t("forgot.s1sub") },
              { title: t("forgot.s2"), sub: t("forgot.s2sub", { n: RESET_PASSWORD_MIN }) },
            ]}
          />
        </>
      )}
      <GhostButton onClick={onBack}>{t("back")}</GhostButton>
    </>
  );
}
