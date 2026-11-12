import nodemailer from 'nodemailer';

/**
 * Mail transport factory.
 *  - ethereal: free fake SMTP; every message gets a public preview URL (great for demos)
 *  - smtp:     any real SMTP server
 *  - json:     no network, used in tests
 * Ethereal account creation is lazy and cached; SMTP_USER/SMTP_PASS can pin a fixed Ethereal inbox.
 */
export function createMailer({ transport, from, smtp }, logger) {
  let transporterPromise = null;

  async function getTransporter() {
    if (transport === 'json') return nodemailer.createTransport({ jsonTransport: true });
    if (transport === 'smtp' || (smtp.user && smtp.pass)) {
      return nodemailer.createTransport({
        host: smtp.host ?? 'smtp.ethereal.email',
        port: smtp.port,
        auth: { user: smtp.user, pass: smtp.pass },
      });
    }
    const account = await nodemailer.createTestAccount();
    logger.info({ user: account.user }, 'Ethereal test inbox created');
    return nodemailer.createTransport({
      host: account.smtp.host,
      port: account.smtp.port,
      secure: account.smtp.secure,
      auth: { user: account.user, pass: account.pass },
    });
  }

  return {
    /** @returns {Promise<{ messageId: string, previewUrl: string | null }>} */
    async send({ to, subject, html, text }) {
      if (!transporterPromise) {
        transporterPromise = getTransporter().catch((err) => {
          transporterPromise = null;
          throw err;
        });
      }
      const transporter = await transporterPromise;
      const info = await transporter.sendMail({ from, to, subject, html, text });
      const previewUrl = nodemailer.getTestMessageUrl(info) || null;
      return { messageId: info.messageId, previewUrl };
    },
  };
}
