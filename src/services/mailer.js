const nodemailer = require("nodemailer");
const { AppError } = require("../utils/errors");

function createMailer(env) {
  const configured = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.SMTP_FROM);
  const transporter = configured
    ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS
      }
    })
    : null;

  async function send({ to, subject, text, html }) {
    if (!transporter) {
      throw new AppError(
        503,
        "email_delivery_unavailable",
        "Email delivery is not configured. Contact the site administrator."
      );
    }

    await transporter.sendMail({
      from: env.SMTP_FROM,
      to,
      subject,
      text,
      html
    });
  }

  return {
    isConfigured() {
      return configured;
    },
    async sendVerification(to, link) {
      await send({
        to,
        subject: "Verify your Safer Minds email",
        text: `Verify your email address: ${link}`,
        html: `<p>Verify your Safer Minds email address:</p><p><a href="${link}">Verify email</a></p>`
      });
    },
    async sendPasswordReset(to, link) {
      await send({
        to,
        subject: "Reset your Safer Minds password",
        text: `Reset your password: ${link}`,
        html: `<p>Reset your Safer Minds password:</p><p><a href="${link}">Reset password</a></p>`
      });
    }
  };
}

module.exports = { createMailer };
