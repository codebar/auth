import { MAGIC_LINK_EXPIRES_IN } from "../../config.js";

// Escape a URL for safe embedding in an HTML attribute.
const escapeHtml = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

// Render the expiry sentence from the lifetime. Floor the minutes so the copy
// never promises more time than the token has, and keep short lifetimes
// readable in seconds.
const expirySentence = (expiresIn) => {
  const minutes = Math.floor(expiresIn / 60);
  if (minutes < 1) return `This link expires in ${expiresIn} seconds.`;
  const unit = minutes === 1 ? "minute" : "minutes";
  return `This link expires in ${minutes} ${unit}.`;
};

// Message bodies for a magic-link email. Shared by the SendGrid and SES
// builders so both transports deliver identical content.
export const magicLinkBody = ({ url, expiresIn = MAGIC_LINK_EXPIRES_IN }) => ({
  text: `Click the link below to sign in to codebar:\n\n${url}\n\n${expirySentence(expiresIn)}`,
  html: `<p>Click the button below to sign in to codebar.</p><p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 18px;background-color:#2e5fa3;color:#ffffff;border-radius:4px;text-decoration:none;">Sign in to codebar</a></p><p>${expirySentence(expiresIn)}</p>`,
});

// Build the SendGrid v3 mail/send request body for a magic-link email.
// Tracked separately so the request shape can be unit-tested without a
// SendGrid API call or the auth instance's DB pool.
export const buildMagicLinkPayload = ({ email, url, fromEmail, subject }) => {
  const body = magicLinkBody({ url });

  return {
    personalizations: [{ to: [{ email }] }],
    from: { email: fromEmail },
    subject,
    tracking_settings: {
      // Magic-link URL must read as the real codebar.io link,
      // not a Sendgrid /LsClick tracking redirect.
      click_tracking: { enable: false },
      open_tracking: { enable: false },
    },
    content: [
      { type: "text/plain", value: body.text },
      { type: "text/html", value: body.html },
    ],
  };
};
