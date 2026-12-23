import { magicLinkBody } from "../app/utils/magic-link-email.js";

// Build the SES v2 SendEmail input for a magic-link email. The message bodies
// come from the shared builder, so both transports deliver identical content.
// Tracking is disabled explicitly: a configuration set or account setting could
// otherwise rewrite the sign-in link after SES accepts it.
export const buildSesSendEmailInput = ({ email, url, fromEmail, subject }) => {
  const body = magicLinkBody({ url });

  return {
    FromEmailAddress: fromEmail,
    Destination: { ToAddresses: [email] },
    Content: {
      Simple: {
        Subject: { Data: subject, Charset: "UTF-8" },
        Body: {
          Text: { Data: body.text, Charset: "UTF-8" },
          Html: { Data: body.html, Charset: "UTF-8" },
        },
      },
    },
    ConfigurationOverrides: {
      Tracking: {
        ClickTrackingEnabled: "DISABLED",
        OpenTrackingEnabled: "DISABLED",
      },
    },
  };
};
