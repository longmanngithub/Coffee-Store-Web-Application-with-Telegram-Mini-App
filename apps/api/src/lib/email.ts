import nodemailer, { type Transporter } from 'nodemailer';

export interface EmailLoggerLike {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface EmailSender {
  sendVerificationEmail(params: { to: string; name: string; verifyUrl: string }): Promise<void>;
  sendPasswordResetEmail(params: { to: string; name: string; resetUrl: string }): Promise<void>;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildEmailHtml(params: {
  heading: string;
  greetingName: string;
  bodyText: string;
  ctaLabel: string;
  ctaUrl: string;
  footerText: string;
}): string {
  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#F7F5F0;color:#1F1D1A;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E6E0D6;border-radius:16px;padding:28px;">
      <tr>
        <td>
          <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#2C4A3E;">Kampot Coffee</p>
          <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#1F1D1A;">${escapeHtml(params.heading)}</h1>
          <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#4A453E;">Hi ${escapeHtml(params.greetingName)},</p>
          <p style="margin:0 0 22px;font-size:15px;line-height:1.5;color:#4A453E;">${escapeHtml(params.bodyText)}</p>
          <p style="margin:0 0 22px;">
            <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;padding:12px 22px;border-radius:9999px;background:#2C4A3E;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;">${escapeHtml(params.ctaLabel)}</a>
          </p>
          <p style="margin:0 0 10px;font-size:12px;line-height:1.5;color:#6E675E;">${escapeHtml(params.footerText)}</p>
          <p style="margin:0;font-size:11px;word-break:break-all;color:#8A8278;">${escapeHtml(params.ctaUrl)}</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export class DefaultEmailSender implements EmailSender {
  private readonly transporter: Transporter | null;
  private readonly from: string;
  private readonly logger: EmailLoggerLike;

  constructor(options: {
    smtpHost: string;
    smtpPort: number;
    smtpUser?: string;
    smtpPass?: string;
    from: string;
    logger: EmailLoggerLike;
  }) {
    this.from = options.from;
    this.logger = options.logger;
    this.transporter =
      options.smtpUser && options.smtpPass
        ? nodemailer.createTransport({
            host: options.smtpHost,
            port: options.smtpPort,
            secure: options.smtpPort === 465,
            auth: {
              user: options.smtpUser,
              pass: options.smtpPass
            },
            connectionTimeout: 8_000,
            greetingTimeout: 8_000,
            socketTimeout: 10_000
          })
        : null;
  }

  private async dispatch(payload: {
    to: string;
    subject: string;
    text: string;
    html: string;
    actionUrl: string;
  }): Promise<void> {
    if (!this.transporter) {
      this.logger.info(
        { to: payload.to, subject: payload.subject, url: payload.actionUrl },
        'Email delivery fallback (SMTP_USER/SMTP_PASS unset): auth action link logged for local testing'
      );
      return;
    }

    try {
      await this.transporter.sendMail({
        from: this.from,
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html
      });
    } catch (err) {
      this.logger.warn({ err, to: payload.to }, 'SMTP email delivery failed while sending auth email');
    }
  }

  async sendVerificationEmail(params: {
    to: string;
    name: string;
    verifyUrl: string;
  }): Promise<void> {
    const greetingName = params.name.trim() || 'there';
    const subject = 'Verify your Kampot Coffee email';
    const text = `Hi ${greetingName},\n\nVerify your Kampot Coffee email address by opening this link:\n${params.verifyUrl}\n\nIf you did not create an account, you can ignore this email.`;
    const html = buildEmailHtml({
      heading: 'Verify your email address',
      greetingName,
      bodyText:
        'Confirm your email address so your Kampot Coffee account stays secure and ready for order updates.',
      ctaLabel: 'Verify Email',
      ctaUrl: params.verifyUrl,
      footerText: 'If the button does not open, copy and paste this link into your browser:'
    });

    await this.dispatch({
      to: params.to,
      subject,
      text,
      html,
      actionUrl: params.verifyUrl
    });
  }

  async sendPasswordResetEmail(params: {
    to: string;
    name: string;
    resetUrl: string;
  }): Promise<void> {
    const greetingName = params.name.trim() || 'there';
    const subject = 'Reset your Kampot Coffee password';
    const text = `Hi ${greetingName},\n\nReset your Kampot Coffee password by opening this link:\n${params.resetUrl}\n\nIf you did not request a password reset, you can safely ignore this email.`;
    const html = buildEmailHtml({
      heading: 'Reset your password',
      greetingName,
      bodyText:
        'We received a request to reset the password on your Kampot Coffee account. Open the link below to choose a new password.',
      ctaLabel: 'Reset Password',
      ctaUrl: params.resetUrl,
      footerText: 'This link expires soon. If you did not request a reset, you can ignore this message:'
    });

    await this.dispatch({
      to: params.to,
      subject,
      text,
      html,
      actionUrl: params.resetUrl
    });
  }
}

export const noopEmailSender: EmailSender = {
  async sendVerificationEmail() {},
  async sendPasswordResetEmail() {}
};
