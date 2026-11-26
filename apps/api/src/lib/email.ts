import nodemailer, { type Transporter } from 'nodemailer';
import { formatUsdCents } from '@coffee/shared';

export interface EmailLoggerLike {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export type OrderEmailStatus = 'paid' | 'preparing' | 'ready_for_pickup' | 'completed' | 'canceled';

export interface OrderEmailItem {
  productName: string;
  quantity: number;
  lineTotalCents: number;
  modifiers: string[];
  specialInstructions?: string | null;
}

export interface OrderStatusEmailPayload {
  to: string;
  customerName: string;
  orderId: string;
  orderNumber: string;
  status: OrderEmailStatus;
  pickupName: string;
  contactPhone?: string | null;
  storeName: string;
  pickupLocationName?: string | null;
  pickupAddress?: string | null;
  pickupInstructions?: string | null;
  operatingHoursText?: string | null;
  totalCents: number;
  currency?: string;
  estimatedPrepMinutes?: number | null;
  items: OrderEmailItem[];
  cancelReason?: string | null;
  orderUrl: string;
  throwOnError?: boolean;
  signal?: AbortSignal;
}

export interface OrderIssueAlertEmailPayload {
  to: string;
  customerName: string;
  orderId: string;
  orderNumber: string;
  pickupName: string;
  storeName: string;
  pickupLocationName?: string | null;
  pickupAddress?: string | null;
  message: string;
  orderUrl: string;
  throwOnError?: boolean;
  signal?: AbortSignal;
}

export interface EmailSender {
  sendVerificationEmail(params: { to: string; name: string; verifyUrl: string }): Promise<void>;
  sendPasswordResetEmail(params: { to: string; name: string; resetUrl: string }): Promise<void>;
  sendOrderStatusEmail(params: OrderStatusEmailPayload): Promise<void>;
  sendOrderIssueAlertEmail(params: OrderIssueAlertEmailPayload): Promise<void>;
  sendGenericEmail?(params: { to: string; subject: string; text: string }): Promise<void>;
  close?(): void;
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

function getOrderEmailStatusCopy(status: OrderEmailStatus): {
  subjectLabel: string;
  heading: string;
  badge: string;
  badgeBg: string;
  badgeColor: string;
  summary: string;
} {
  switch (status) {
    case 'paid':
      return {
        subjectLabel: 'Order Confirmed',
        heading: 'Order Confirmed!',
        badge: 'Confirmed · Paid',
        badgeBg: '#E7F1EC',
        badgeColor: '#235C42',
        summary: 'Your payment is verified and your cup ticket has been sent to the espresso bar.'
      };
    case 'preparing':
      return {
        subjectLabel: 'Preparing Your Drinks',
        heading: 'Now Preparing Your Drinks',
        badge: 'Preparing at Bar',
        badgeBg: '#FDF1E3',
        badgeColor: '#824F12',
        summary: 'Our barista is crafting your drinks right now.'
      };
    case 'ready_for_pickup':
      return {
        subjectLabel: 'Ready for Pickup',
        heading: 'Ready for Pickup!',
        badge: 'Ready at Counter',
        badgeBg: '#E7F1EC',
        badgeColor: '#235C42',
        summary: 'Your order is waiting at the pickup counter. Show your order number below.'
      };
    case 'completed':
      return {
        subjectLabel: 'Order Completed',
        heading: 'Order Picked Up — Enjoy!',
        badge: 'Completed',
        badgeBg: '#EDE9E0',
        badgeColor: '#1C1915',
        summary: 'Thanks for visiting Kampot Coffee! We hope you enjoy every sip.'
      };
    case 'canceled':
      return {
        subjectLabel: 'Order Canceled',
        heading: 'Order Canceled',
        badge: 'Canceled',
        badgeBg: '#FBEAE8',
        badgeColor: '#A63229',
        summary: 'This order has been canceled.'
      };
  }
}

export function formatOrderStatusEmailContent(params: OrderStatusEmailPayload): {
  subject: string;
  text: string;
  html: string;
} {
  const copy = getOrderEmailStatusCopy(params.status);
  const greetingName = params.customerName.trim() || params.pickupName.trim() || 'there';
  const currency = (params.currency ?? 'USD').trim();
  const branchLabel = params.pickupLocationName ?? params.storeName;

  const subject = `${params.storeName} — ${copy.subjectLabel} (#${params.orderNumber})`;

  const textLines: string[] = [
    `Hi ${greetingName},`,
    '',
    `${copy.heading} (${params.orderNumber})`,
    copy.summary,
    '',
    `Order: ${params.orderNumber}`,
    `Status: ${copy.badge}`,
    `Pickup Name: ${params.pickupName}`
  ];

  if (params.contactPhone) {
    textLines.push(`Contact Phone: ${params.contactPhone}`);
  }
  if ((params.status === 'paid' || params.status === 'preparing') && params.estimatedPrepMinutes) {
    textLines.push(`Est. Pickup: ~${params.estimatedPrepMinutes} min`);
  }
  if (params.status === 'canceled' && params.cancelReason) {
    textLines.push('', `Reason: ${params.cancelReason}`);
  }
  if (params.items.length > 0) {
    textLines.push('', 'Items:');
    for (const item of params.items) {
      const mods = item.modifiers.length > 0 ? ` (${item.modifiers.join(' · ')})` : '';
      textLines.push(
        `- ${item.quantity}x ${item.productName}${mods} — ${formatUsdCents(item.lineTotalCents)}`
      );
      if (item.specialInstructions) {
        textLines.push(`  Note: ${item.specialInstructions}`);
      }
    }
  }
  textLines.push('', `Total: ${formatUsdCents(params.totalCents)} ${currency}`);
  if (branchLabel || params.pickupAddress) {
    textLines.push('', `Pickup Location: ${branchLabel}`);
    if (params.pickupAddress) textLines.push(params.pickupAddress);
    if (params.operatingHoursText) textLines.push(`Hours: ${params.operatingHoursText}`);
  }
  textLines.push('', `View live status: ${params.orderUrl}`);

  const steps: Array<{ key: OrderEmailStatus; label: string }> = [
    { key: 'paid', label: 'Confirmed' },
    { key: 'preparing', label: 'Preparing' },
    { key: 'ready_for_pickup', label: 'Ready' },
    { key: 'completed', label: 'Picked Up' }
  ];
  const activeStepIdx = steps.findIndex((s) => s.key === params.status);
  const progressHtml =
    params.status !== 'canceled'
      ? `<p style="margin:0 0 18px;padding:10px 12px;background:#F7F5F0;border-radius:12px;font-size:12px;color:#4A453E;">${steps
          .map((s, idx) =>
            idx <= activeStepIdx
              ? `<strong style="color:#2C4A3E;">&#9679; ${escapeHtml(s.label)}</strong>`
              : `<span style="color:#8A8278;">&#9675; ${escapeHtml(s.label)}</span>`
          )
          .join(' &rarr; ')}</p>`
      : '';

  const cancelHtml =
    params.status === 'canceled' && params.cancelReason
      ? `<div style="margin:0 0 18px;padding:12px 14px;background:#FBEAE8;border-radius:12px;color:#A63229;font-size:13px;"><strong>Reason:</strong> ${escapeHtml(params.cancelReason)}</div>`
      : '';

  const itemsHtml = params.items
    .map((item) => {
      const modsHtml =
        item.modifiers.length > 0
          ? `<div style="font-size:12px;color:#6E675E;margin-top:2px;">${escapeHtml(item.modifiers.join(' · '))}</div>`
          : '';
      const noteHtml = item.specialInstructions
        ? `<div style="font-size:12px;color:#4A453E;margin-top:4px;font-style:italic;">Note: ${escapeHtml(item.specialInstructions)}</div>`
        : '';
      return `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #EDE9E0;vertical-align:top;">
          <strong style="font-size:14px;color:#1F1D1A;">${item.quantity}&times; ${escapeHtml(item.productName)}</strong>
          ${modsHtml}
          ${noteHtml}
        </td>
        <td style="padding:8px 0;border-bottom:1px solid #EDE9E0;vertical-align:top;text-align:right;font-weight:600;font-size:14px;color:#1F1D1A;white-space:nowrap;">
          ${escapeHtml(formatUsdCents(item.lineTotalCents))}
        </td>
      </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#F7F5F0;color:#1F1D1A;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;margin:0 auto;background:#FFFFFF;border:1px solid #E6E0D6;border-radius:16px;padding:28px;">
      <tr>
        <td>
          <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#2C4A3E;">${escapeHtml(params.storeName)}</p>
          <span style="display:inline-block;margin:0 0 12px;padding:4px 10px;border-radius:9999px;background:${copy.badgeBg};color:${copy.badgeColor};font-size:12px;font-weight:700;">${escapeHtml(copy.badge)}</span>
          <h1 style="margin:0 0 10px;font-size:22px;line-height:1.25;color:#1F1D1A;">${escapeHtml(copy.heading)}</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#4A453E;">Hi ${escapeHtml(greetingName)}, ${escapeHtml(copy.summary)}</p>
          ${progressHtml}
          ${cancelHtml}
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;font-size:13px;color:#4A453E;">
            <tr><td style="padding:3px 0;color:#6E675E;">Order</td><td style="padding:3px 0;text-align:right;font-weight:700;font-family:ui-monospace,SFMono-Regular,monospace;color:#1F1D1A;">${escapeHtml(params.orderNumber)}</td></tr>
            <tr><td style="padding:3px 0;color:#6E675E;">Pickup Name</td><td style="padding:3px 0;text-align:right;font-weight:600;color:#1F1D1A;">${escapeHtml(params.pickupName)}</td></tr>
            ${
              params.contactPhone
                ? `<tr><td style="padding:3px 0;color:#6E675E;">Contact Phone</td><td style="padding:3px 0;text-align:right;font-weight:600;color:#1F1D1A;">${escapeHtml(params.contactPhone)}</td></tr>`
                : ''
            }
            ${
              (params.status === 'paid' || params.status === 'preparing') &&
              params.estimatedPrepMinutes
                ? `<tr><td style="padding:3px 0;color:#6E675E;">Est. Pickup</td><td style="padding:3px 0;text-align:right;font-weight:600;color:#2C4A3E;">~${params.estimatedPrepMinutes} min</td></tr>`
                : ''
            }
          </table>
          ${
            itemsHtml
              ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px;border-top:1px solid #EDE9E0;">${itemsHtml}</table>`
              : ''
          }
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;">
            <tr>
              <td style="font-size:15px;font-weight:700;color:#1F1D1A;">Total</td>
              <td style="text-align:right;font-size:16px;font-weight:800;color:#2C4A3E;">${escapeHtml(formatUsdCents(params.totalCents))} ${escapeHtml(currency)}</td>
            </tr>
          </table>
          <div style="margin:0 0 22px;padding:12px 14px;background:#F7F5F0;border-radius:12px;font-size:13px;line-height:1.5;color:#4A453E;">
            <strong style="display:block;color:#1F1D1A;">${escapeHtml(branchLabel)}</strong>
            ${params.pickupAddress ? `<div>${escapeHtml(params.pickupAddress)}</div>` : ''}
            ${params.operatingHoursText ? `<div style="color:#6E675E;">${escapeHtml(params.operatingHoursText)}</div>` : ''}
          </div>
          <p style="margin:0;">
            <a href="${escapeHtml(params.orderUrl)}" style="display:inline-block;padding:12px 22px;border-radius:9999px;background:#2C4A3E;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;">View Live Order Status</a>
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return {
    subject,
    text: textLines.join('\n'),
    html
  };
}

export function formatOrderIssueAlertEmailContent(params: OrderIssueAlertEmailPayload): {
  subject: string;
  text: string;
  html: string;
} {
  const greetingName = params.customerName.trim() || params.pickupName.trim() || 'there';
  const branchLabel = params.pickupLocationName ?? params.storeName;
  const subject = `Action Needed: Barista Message for Order #${params.orderNumber}`;
  const text = [
    `Hi ${greetingName},`,
    '',
    `Our barista at ${branchLabel} sent you a message about order ${params.orderNumber}:`,
    '',
    params.message,
    '',
    params.pickupAddress ? `Branch: ${branchLabel} (${params.pickupAddress})` : `Branch: ${branchLabel}`,
    `View your order: ${params.orderUrl}`
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#F7F5F0;color:#1F1D1A;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;margin:0 auto;background:#FFFFFF;border:1px solid #E6E0D6;border-radius:16px;padding:28px;">
      <tr>
        <td>
          <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#2C4A3E;">${escapeHtml(params.storeName)}</p>
          <span style="display:inline-block;margin:0 0 12px;padding:4px 10px;border-radius:9999px;background:#FDF1E3;color:#824F12;font-size:12px;font-weight:700;">Barista Message &middot; ${escapeHtml(params.orderNumber)}</span>
          <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#1F1D1A;">Question About Your Order</h1>
          <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#4A453E;">Hi ${escapeHtml(greetingName)},</p>
          <div style="margin:0 0 20px;padding:14px 16px;background:#FDF1E3;border:1px solid #F2D7B4;border-radius:12px;font-size:15px;line-height:1.5;color:#1F1D1A;">
            ${escapeHtml(params.message)}
          </div>
          <div style="margin:0 0 22px;font-size:13px;color:#6E675E;">
            <strong>${escapeHtml(branchLabel)}</strong>${params.pickupAddress ? ` &middot; ${escapeHtml(params.pickupAddress)}` : ''}
          </div>
          <p style="margin:0;">
            <a href="${escapeHtml(params.orderUrl)}" style="display:inline-block;padding:12px 22px;border-radius:9999px;background:#2C4A3E;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;">Open Order #${escapeHtml(params.orderNumber)}</a>
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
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
    actionUrl?: string;
    kind: string;
    throwOnError?: boolean;
    signal?: AbortSignal;
  }): Promise<void> {
    if (payload.signal?.aborted) {
      const reason =
        payload.signal.reason instanceof Error
          ? payload.signal.reason
          : new Error('Email dispatch aborted');
      if (payload.throwOnError) {
        throw reason;
      }
      return;
    }

    if (!this.transporter) {
      this.logger.info(
        {
          to: payload.to,
          subject: payload.subject,
          ...(payload.actionUrl ? { url: payload.actionUrl } : {}),
          kind: payload.kind
        },
        'Email delivery fallback (SMTP_USER/SMTP_PASS unset): email logged for local testing'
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
      this.logger.warn(
        { err, to: payload.to, kind: payload.kind },
        'SMTP email delivery failed while sending email'
      );
      if (payload.throwOnError) {
        throw err;
      }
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
      actionUrl: params.verifyUrl,
      kind: 'auth_verification'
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
      actionUrl: params.resetUrl,
      kind: 'auth_password_reset'
    });
  }

  async sendOrderStatusEmail(params: OrderStatusEmailPayload): Promise<void> {
    const content = formatOrderStatusEmailContent(params);
    await this.dispatch({
      to: params.to,
      subject: content.subject,
      text: content.text,
      html: content.html,
      actionUrl: params.orderUrl,
      kind: `order_status_${params.status}`,
      throwOnError: params.throwOnError,
      signal: params.signal
    });
  }

  async sendOrderIssueAlertEmail(params: OrderIssueAlertEmailPayload): Promise<void> {
    const content = formatOrderIssueAlertEmailContent(params);
    await this.dispatch({
      to: params.to,
      subject: content.subject,
      text: content.text,
      html: content.html,
      actionUrl: params.orderUrl,
      kind: 'order_issue_alert',
      throwOnError: params.throwOnError,
      signal: params.signal
    });
  }

  async sendGenericEmail(params: { to: string; subject: string; text: string }): Promise<void> {
    const bodyHtml = escapeHtml(params.text).replace(/\r?\n/g, '<br/>');
    const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#F7F5F0;color:#1F1D1A;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#FFFFFF;border:1px solid #E6E0D6;border-radius:16px;padding:28px;">
      <tr>
        <td>
          <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#2C4A3E;">Kampot Coffee</p>
          <h1 style="margin:0 0 14px;font-size:20px;line-height:1.3;color:#1F1D1A;">${escapeHtml(params.subject)}</h1>
          <p style="margin:0;font-size:15px;line-height:1.6;color:#4A453E;">${bodyHtml}</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
    await this.dispatch({
      to: params.to,
      subject: params.subject,
      text: params.text,
      html,
      kind: 'generic_email'
    });
  }

  close(): void {
    this.transporter?.close();
  }
}

export const noopEmailSender: EmailSender = {
  async sendVerificationEmail() {},
  async sendPasswordResetEmail() {},
  async sendOrderStatusEmail() {},
  async sendOrderIssueAlertEmail() {}
};
