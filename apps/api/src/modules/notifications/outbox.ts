import { and, eq } from 'drizzle-orm';
import { formatMoney, type NotificationChannel, type SupportedLocale } from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { merchantCustomers, notificationDeliveries } from '../../db/platformTenancySchema.js';
import type { EmailSender } from '../../lib/email.js';
import type { TelegramNotifier } from '../telegram/notifier.js';

export interface NotificationTemplatePayload {
  orderNumber?: string;
  pickupName?: string;
  amountFormatted?: string;
  messageText?: string;
}

const TEMPLATES: Record<
  SupportedLocale,
  Record<string, (p: NotificationTemplatePayload) => { subject: string; body: string }>
> = {
  en: {
    'order.status_changed': (p) => ({
      subject: `Order ${p.orderNumber ?? ''} update`,
      body: p.messageText ?? `Your order ${p.orderNumber ?? ''} has an update.`
    }),
    'order.issue_alert': (p) => ({
      subject: `Important message about order ${p.orderNumber ?? ''}`,
      body: p.messageText ?? 'Staff sent an alert regarding your order.'
    }),
    'auth.email_otp': (p) => ({
      subject: 'Your sign-in verification code',
      body: p.messageText ?? 'Use your 6-digit verification code.'
    }),
    'marketing.promo': (p) => ({
      subject: 'Kampot Coffee Updates',
      body: p.messageText ?? 'Special seasonal drinks are now available.'
    }),
    'ops.shift_published': (p) => ({
      subject: 'New shift schedule published',
      body: p.messageText ?? 'Your branch shift schedule has been published.'
    }),
    'ops.swap_decided': (p) => ({
      subject: 'Shift swap update',
      body: p.messageText ?? 'Your shift swap request has been reviewed.'
    }),
    'ops.leave_decided': (p) => ({
      subject: 'Leave request update',
      body: p.messageText ?? 'Your leave request has been reviewed.'
    }),
    'ops.checklist_missed': (p) => ({
      subject: 'Overdue operating checklist alert',
      body: p.messageText ?? 'An assigned branch checklist is overdue for completion.'
    }),
    'ops.cert_expiring': (p) => ({
      subject: 'Training certification expiry notice',
      body: p.messageText ?? 'A staff training certification is expiring soon or expired.'
    }),
    'ops.equipment_maintenance': (p) => ({
      subject: 'Equipment maintenance restriction update',
      body: p.messageText ?? 'Branch equipment maintenance status was updated.'
    })
  },
  kh: {
    'order.status_changed': (p) => ({
      subject: `បច្ចុប្បន្នភាពការកម្ម៉ង់ ${p.orderNumber ?? ''}`,
      body: p.messageText ?? `ការកម្ម៉ង់ ${p.orderNumber ?? ''} របស់អ្នកមានការផ្លាស់ប្តូរ។`
    }),
    'order.issue_alert': (p) => ({
      subject: `ដំណឹងសំខាន់អំពីការកម្ម៉ង់ ${p.orderNumber ?? ''}`,
      body: p.messageText ?? 'បុគ្គលិកបានផ្ញើសារជូនដំណឹងអំពីការកម្ម៉ង់របស់អ្នក។'
    }),
    'auth.email_otp': (p) => ({
      subject: 'លេខកូដផ្ទៀងផ្ទាត់ OTP របស់អ្នក',
      body: p.messageText ?? 'សូមប្រើលេខកូដ ៦ ខ្ទង់ដើម្បីផ្ទៀងផ្ទាត់។'
    }),
    'marketing.promo': (p) => ({
      subject: 'ដំណឹងប្រូម៉ូសិនថ្មី',
      body: p.messageText ?? 'ភេសជ្ជៈពិសេសប្រចាំរដូវកាលមានលក់ហើយ!'
    }),
    'ops.shift_published': (p) => ({
      subject: 'បានផ្សព្វផ្សាយកាលវិភាគវេនថ្មី',
      body: p.messageText ?? 'កាលវិភាគវេនធ្វើការរបស់អ្នកនៅសាខាត្រូវបានផ្សព្វផ្សាយហើយ។'
    }),
    'ops.swap_decided': (p) => ({
      subject: 'បច្ចុប្បន្នភាពសំណើប្តូរវេន',
      body: p.messageText ?? 'សំណើប្តូរវេនរបស់អ្នកត្រូវបានពិនិត្យហើយ។'
    }),
    'ops.leave_decided': (p) => ({
      subject: 'បច្ចុប្បន្នភាពសំណើឈប់សម្រាក',
      body: p.messageText ?? 'សំណើសុំច្បាប់ឈប់សម្រាករបស់អ្នកត្រូវបានពិនិត្យហើយ។'
    }),
    'ops.checklist_missed': (p) => ({
      subject: 'ការជូនដំណឹងបញ្ជីត្រួតពិនិត្យយឺតពេល',
      body: p.messageText ?? 'បញ្ជីត្រួតពិនិត្យប្រចាំថ្ងៃមួយនៅសាខាបានហួសកាលកំណត់។'
    }),
    'ops.cert_expiring': (p) => ({
      subject: 'ការជូនដំណឹងផុតកំណត់វិញ្ញាបនបត្របណ្តុះបណ្តាល',
      body: p.messageText ?? 'វិញ្ញាបនបត្របណ្តុះបណ្តាលបុគ្គលិកជិតផុតកំណត់ ឬផុតកំណត់ហើយ។'
    }),
    'ops.equipment_maintenance': (p) => ({
      subject: 'បច្ចុប្បន្នភាពការជួសជុលឧបករណ៍',
      body: p.messageText ?? 'ស្ថានភាពថែទាំឧបករណ៍សាខាត្រូវបានធ្វើបច្ចុប្បន្នភាព។'
    })
  }
};

export function renderLocalizedNotification(
  templateKey: string,
  locale: SupportedLocale,
  payload: NotificationTemplatePayload
): { subject: string; body: string } {
  const fn = TEMPLATES[locale]?.[templateKey] ?? TEMPLATES.en[templateKey];
  if (fn) {
    return fn(payload);
  }
  return {
    subject: templateKey,
    body: payload.messageText ?? ''
  };
}

export async function dispatchTrackedNotification(
  db: AppDb,
  deps: {
    emailSender?: EmailSender;
    telegramNotifier?: TelegramNotifier;
  },
  input: {
    merchantId: string;
    orderId?: string | null;
    customerId?: string | null;
    channel: NotificationChannel;
    category: 'transactional' | 'promotional';
    templateKey: string;
    locale?: SupportedLocale;
    recipientEmail?: string | null;
    telegramChatId?: string | null;
    payload: NotificationTemplatePayload;
  }
): Promise<typeof notificationDeliveries.$inferSelect> {
  let effectiveLocale: SupportedLocale = input.locale ?? 'en';

  if (input.customerId) {
    const [mc] = await db
      .select()
      .from(merchantCustomers)
      .where(
        and(
          eq(merchantCustomers.merchantId, input.merchantId),
          eq(merchantCustomers.customerId, input.customerId)
        )
      )
      .limit(1);
    if (mc) {
      if (!input.locale && (mc.preferredLocale === 'kh' || mc.preferredLocale === 'en')) {
        effectiveLocale = mc.preferredLocale;
      }
      if (input.category === 'promotional' && mc.marketingConsentStatus !== 'opted_in') {
        const [skipped] = await db
          .insert(notificationDeliveries)
          .values({
            merchantId: input.merchantId,
            orderId: input.orderId ?? null,
            customerId: input.customerId,
            channel: input.channel,
            templateKey: input.templateKey,
            locale: effectiveLocale,
            recipient: input.recipientEmail ?? input.telegramChatId ?? null,
            payloadJson: input.payload as Record<string, unknown>,
            status: 'skipped_consent',
            attemptCount: 0,
            lastError: 'Customer has not opted into marketing notifications.'
          })
          .returning();
        return skipped!;
      }
    }
  }

  const rendered = renderLocalizedNotification(input.templateKey, effectiveLocale, input.payload);
  const [record] = await db
    .insert(notificationDeliveries)
    .values({
      merchantId: input.merchantId,
      orderId: input.orderId ?? null,
      customerId: input.customerId ?? null,
      channel: input.channel,
      templateKey: input.templateKey,
      locale: effectiveLocale,
      recipient: input.recipientEmail ?? input.telegramChatId ?? null,
      payloadJson: { ...input.payload, subject: rendered.subject, body: rendered.body },
      status: 'pending',
      attemptCount: 1
    })
    .returning();

  try {
    if (input.channel === 'email' && input.recipientEmail && deps.emailSender) {
      if (deps.emailSender.sendGenericEmail) {
        await deps.emailSender.sendGenericEmail({
          to: input.recipientEmail,
          subject: rendered.subject,
          text: rendered.body
        });
      } else {
        await deps.emailSender.sendVerificationEmail({
          to: input.recipientEmail,
          name: input.payload.pickupName ?? input.recipientEmail,
          verifyUrl: rendered.body
        });
      }
    } else if (
      input.channel === 'telegram' &&
      input.telegramChatId &&
      deps.telegramNotifier?.notifyOrderIssueAlert
    ) {
      await deps.telegramNotifier.notifyOrderIssueAlert({
        telegramUserId: input.telegramChatId,
        allowsWriteToPm: true,
        orderId: input.orderId ?? '',
        orderNumber: input.payload.orderNumber ?? '',
        pickupName: input.payload.pickupName ?? 'Customer',
        message: rendered.body
      });
    }

    const [sent] = await db
      .update(notificationDeliveries)
      .set({
        status: 'sent',
        sentAt: new Date(),
        updatedAt: new Date()
      })
      .where(eq(notificationDeliveries.id, record!.id))
      .returning();
    return sent!;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Notification dispatch error';
    const [failed] = await db
      .update(notificationDeliveries)
      .set({
        status: 'failed',
        lastError: message.slice(0, 400),
        updatedAt: new Date()
      })
      .where(eq(notificationDeliveries.id, record!.id))
      .returning();
    return failed!;
  }
}

export { formatMoney };
