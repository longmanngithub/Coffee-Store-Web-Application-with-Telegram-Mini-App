import crypto from 'node:crypto';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { phoneSchema, type AccountLinkCodeDto, type Platform } from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import {
  accountLinkTokens,
  authIdentities,
  authUsers,
  cartItemOptions,
  cartItems,
  carts,
  customers,
  orders,
  sessions,
  telegramLoginTokens
} from '../../db/schema.js';
import { hashToken } from '../../lib/crypto.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';

const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LINK_CODE_LENGTH = 8;
const LINK_CODE_TTL_MS = 10 * 60 * 1000;

export function normalizeLinkCode(raw: string): string {
  return raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function formatLinkCode(normalized: string): string {
  if (normalized.length === 8) {
    return `${normalized.slice(0, 4)}-${normalized.slice(4)}`;
  }
  return normalized;
}

function generateRawLinkCode(): string {
  const bytes = crypto.randomBytes(LINK_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < LINK_CODE_LENGTH; i++) {
    code += LINK_CODE_ALPHABET[bytes[i]! % LINK_CODE_ALPHABET.length]!;
  }
  return code;
}

function cartLineSignature(
  productId: string,
  optionValueIds: string[],
  specialInstructions: string | null
): string {
  const sortedOpts = [...new Set(optionValueIds)].sort().join(',');
  return `${productId}::${sortedOpts}::${specialInstructions ?? ''}`;
}

export async function generateAccountLinkCode(
  db: AppDb,
  params: {
    customerId: string;
    platform: Platform;
    botUsername?: string;
  }
): Promise<AccountLinkCodeDto> {
  const { customerId, platform, botUsername } = params;

  const [customerRow] = await db
    .select({
      id: customers.id,
      betterAuthUserId: customers.betterAuthUserId
    })
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);

  if (!customerRow) {
    throw notFound('CUSTOMER_NOT_FOUND', 'Customer account not found.');
  }

  const [tgIdentity] = await db
    .select({ id: authIdentities.id })
    .from(authIdentities)
    .where(and(eq(authIdentities.customerId, customerId), eq(authIdentities.provider, 'telegram')))
    .limit(1);

  if (customerRow.betterAuthUserId && tgIdentity) {
    throw conflict('ALREADY_LINKED', 'Your Web and Telegram accounts are already linked.');
  }

  const initiatorSide: Platform = customerRow.betterAuthUserId ? 'web' : 'telegram';
  if (initiatorSide === 'telegram' && !tgIdentity) {
    throw badRequest('TELEGRAM_ACCOUNT_REQUIRED', 'A Telegram or Web account is required.');
  }

  const rawCode = generateRawLinkCode();
  const codeHash = hashToken(rawCode);
  const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);

  await db.transaction(async (tx) => {
    await tx
      .delete(accountLinkTokens)
      .where(
        and(
          eq(accountLinkTokens.initiatorCustomerId, customerId),
          isNull(accountLinkTokens.consumedAt)
        )
      );

    await tx.insert(accountLinkTokens).values({
      codeHash,
      initiatorCustomerId: customerId,
      initiatorPlatform: initiatorSide,
      expiresAt
    });
  });

  const cleanBotUsername = botUsername?.replace(/^@/, '').trim();
  const deepLinkUrl =
    initiatorSide === 'web' && cleanBotUsername
      ? `https://t.me/${cleanBotUsername}?start=link_${rawCode}`
      : null;

  return {
    code: formatLinkCode(rawCode),
    expiresAt: expiresAt.toISOString(),
    deepLinkUrl
  };
}

export async function redeemAccountLinkCode(
  db: AppDb,
  params: {
    rawCode: string;
    redeemerCustomerId: string;
    redeemerPlatform: Platform;
  }
): Promise<{ targetCustomerId: string; merged: boolean }> {
  const normalized = normalizeLinkCode(params.rawCode);
  if (normalized.length < 6 || normalized.length > 32) {
    throw badRequest('INVALID_LINK_CODE', 'Please enter a valid account link code.');
  }

  const codeHash = hashToken(normalized);
  const now = new Date();

  const [token] = await db
    .select()
    .from(accountLinkTokens)
    .where(eq(accountLinkTokens.codeHash, codeHash))
    .limit(1);

  if (!token || token.consumedAt !== null || token.expiresAt <= now) {
    throw badRequest(
      'INVALID_OR_EXPIRED_LINK_CODE',
      'This link code is invalid or has expired. Generate a new code and try again.'
    );
  }

  const [redeemerCustomer] = await db
    .select({
      id: customers.id,
      betterAuthUserId: customers.betterAuthUserId
    })
    .from(customers)
    .where(eq(customers.id, params.redeemerCustomerId))
    .limit(1);

  if (!redeemerCustomer) {
    throw notFound('CUSTOMER_NOT_FOUND', 'Customer account not found.');
  }

  const [redeemerTg] = await db
    .select({ id: authIdentities.id })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.customerId, redeemerCustomer.id),
        eq(authIdentities.provider, 'telegram')
      )
    )
    .limit(1);

  if (redeemerCustomer.betterAuthUserId && redeemerTg) {
    throw conflict('ALREADY_LINKED', 'Your Web and Telegram accounts are already linked.');
  }

  const redeemerSide: Platform = redeemerCustomer.betterAuthUserId
    ? 'web'
    : redeemerTg
      ? 'telegram'
      : params.redeemerPlatform;

  if (token.initiatorPlatform === redeemerSide) {
    throw badRequest(
      'LINK_PLATFORM_MISMATCH',
      token.initiatorPlatform === 'web'
        ? 'Open the Telegram Mini App (or sign in with Telegram) to redeem a Web link code.'
        : 'Sign in with an Email/Web account to redeem a Telegram link code.'
    );
  }

  return db.transaction(async (tx) => {
    const [consumed] = await tx
      .update(accountLinkTokens)
      .set({ consumedAt: now })
      .where(
        and(
          eq(accountLinkTokens.id, token.id),
          isNull(accountLinkTokens.consumedAt),
          gt(accountLinkTokens.expiresAt, now)
        )
      )
      .returning({ id: accountLinkTokens.id });

    if (!consumed) {
      throw badRequest(
        'INVALID_OR_EXPIRED_LINK_CODE',
        'This link code was already used or has expired.'
      );
    }

    const webCustomerId =
      token.initiatorPlatform === 'web' ? token.initiatorCustomerId : params.redeemerCustomerId;
    const telegramCustomerId =
      token.initiatorPlatform === 'telegram' ? token.initiatorCustomerId : params.redeemerCustomerId;

    if (webCustomerId === telegramCustomerId) {
      return { targetCustomerId: webCustomerId, merged: false };
    }

    const [webCustomer] = await tx
      .select()
      .from(customers)
      .where(eq(customers.id, webCustomerId))
      .limit(1);

    const [telegramCustomer] = await tx
      .select()
      .from(customers)
      .where(eq(customers.id, telegramCustomerId))
      .limit(1);

    if (!webCustomer || !telegramCustomer) {
      throw notFound('CUSTOMER_NOT_FOUND', 'One of the accounts to link could not be found.');
    }

    if (!webCustomer.betterAuthUserId) {
      throw badRequest('WEB_ACCOUNT_REQUIRED', 'The Web account is missing Better Auth credentials.');
    }

    const [existingWebTg] = await tx
      .select({ id: authIdentities.id })
      .from(authIdentities)
      .where(
        and(eq(authIdentities.customerId, webCustomer.id), eq(authIdentities.provider, 'telegram'))
      )
      .limit(1);

    if (existingWebTg) {
      throw conflict('WEB_ALREADY_LINKED', 'This Web account is already linked to a Telegram account.');
    }

    if (telegramCustomer.betterAuthUserId) {
      throw conflict(
        'TELEGRAM_ALREADY_LINKED',
        'This Telegram account is already linked to another Web account.'
      );
    }

    const [tgIdentity] = await tx
      .select({ id: authIdentities.id })
      .from(authIdentities)
      .where(
        and(
          eq(authIdentities.customerId, telegramCustomer.id),
          eq(authIdentities.provider, 'telegram')
        )
      )
      .limit(1);

    if (!tgIdentity) {
      throw badRequest('TELEGRAM_ACCOUNT_REQUIRED', 'Telegram identity could not be found.');
    }

    // Reassign orders, Telegram identity, and Telegram sessions onto canonical Web customer
    await tx
      .update(orders)
      .set({ customerId: webCustomer.id, updatedAt: now })
      .where(eq(orders.customerId, telegramCustomer.id));

    await tx
      .update(authIdentities)
      .set({ customerId: webCustomer.id, updatedAt: now })
      .where(eq(authIdentities.customerId, telegramCustomer.id));

    await tx
      .update(sessions)
      .set({ customerId: webCustomer.id })
      .where(eq(sessions.customerId, telegramCustomer.id));

    if (!webCustomer.avatarUrl && telegramCustomer.avatarUrl) {
      await tx
        .update(customers)
        .set({ avatarUrl: telegramCustomer.avatarUrl, updatedAt: now })
        .where(eq(customers.id, webCustomer.id));

      const [linkedWebUser] = await tx
        .select({ image: authUsers.image })
        .from(authUsers)
        .where(eq(authUsers.id, webCustomer.betterAuthUserId))
        .limit(1);

      if (linkedWebUser && !linkedWebUser.image) {
        await tx
          .update(authUsers)
          .set({ image: telegramCustomer.avatarUrl, updatedAt: now })
          .where(eq(authUsers.id, webCustomer.betterAuthUserId));
      }
    }

    // Merge per-merchant carts cleanly, combining identical drink configurations up to max qty 20
    const sourceCarts = await tx
      .select({ id: carts.id, merchantId: carts.merchantId })
      .from(carts)
      .where(eq(carts.customerId, telegramCustomer.id));

    for (const sourceCart of sourceCarts) {
      const sourceItems = await tx
        .select()
        .from(cartItems)
        .where(eq(cartItems.cartId, sourceCart.id));

      if (sourceItems.length > 0) {
        await tx
          .insert(carts)
          .values({ merchantId: sourceCart.merchantId, customerId: webCustomer.id })
          .onConflictDoNothing({ target: [carts.merchantId, carts.customerId] });

        const [targetCart] = await tx
          .select({ id: carts.id })
          .from(carts)
          .where(
            and(eq(carts.merchantId, sourceCart.merchantId), eq(carts.customerId, webCustomer.id))
          )
          .limit(1);

        if (targetCart) {
          const targetItems = await tx
            .select()
            .from(cartItems)
            .where(eq(cartItems.cartId, targetCart.id));

          const allItemIds = [...sourceItems.map((i) => i.id), ...targetItems.map((i) => i.id)];
          const allOptRows =
            allItemIds.length > 0
              ? await tx
                  .select()
                  .from(cartItemOptions)
                  .where(inArray(cartItemOptions.cartItemId, allItemIds))
              : [];

          const optsByItemId = new Map<string, string[]>();
          for (const opt of allOptRows) {
            const list = optsByItemId.get(opt.cartItemId) ?? [];
            list.push(opt.optionValueId);
            optsByItemId.set(opt.cartItemId, list);
          }

          const targetBySig = new Map<string, (typeof targetItems)[number]>();
          for (const ti of targetItems) {
            const sig = cartLineSignature(
              ti.productId,
              optsByItemId.get(ti.id) ?? [],
              ti.specialInstructions
            );
            targetBySig.set(sig, ti);
          }

          for (const si of sourceItems) {
            const sig = cartLineSignature(
              si.productId,
              optsByItemId.get(si.id) ?? [],
              si.specialInstructions
            );
            const match = targetBySig.get(sig);
            if (match) {
              const mergedQty = Math.min(20, match.quantity + si.quantity);
              await tx
                .update(cartItems)
                .set({ quantity: mergedQty, updatedAt: now })
                .where(eq(cartItems.id, match.id));
              await tx.delete(cartItems).where(eq(cartItems.id, si.id));
            } else {
              await tx
                .update(cartItems)
                .set({ cartId: targetCart.id, updatedAt: now })
                .where(eq(cartItems.id, si.id));
            }
          }

          await tx.update(carts).set({ updatedAt: now }).where(eq(carts.id, targetCart.id));
        }
      }

      await tx.delete(carts).where(eq(carts.id, sourceCart.id));
    }

    await tx.execute(sql`
      INSERT INTO merchant_customers (merchant_id, customer_id, is_guest, preferred_locale, marketing_consent_status, marketing_consented_at)
      SELECT mc.merchant_id, ${webCustomer.id}::uuid, false, mc.preferred_locale, mc.marketing_consent_status, mc.marketing_consented_at
      FROM merchant_customers mc
      WHERE mc.customer_id = ${telegramCustomer.id}::uuid
      ON CONFLICT (merchant_id, customer_id) DO NOTHING
    `);

    if (!webCustomer.phone && telegramCustomer.phone) {
      await tx
        .update(customers)
        .set({ phone: telegramCustomer.phone, updatedAt: now })
        .where(eq(customers.id, webCustomer.id));
    }

    await tx.execute(sql`
      INSERT INTO merchant_customers (
        merchant_id,
        customer_id,
        is_guest,
        preferred_locale,
        marketing_consent_status,
        marketing_consented_at
      )
      SELECT
        merchant_id,
        ${webCustomer.id}::uuid,
        false,
        preferred_locale,
        marketing_consent_status,
        marketing_consented_at
      FROM merchant_customers
      WHERE customer_id = ${telegramCustomer.id}::uuid
      ON CONFLICT (merchant_id, customer_id) DO NOTHING
    `);

    await tx
      .delete(accountLinkTokens)
      .where(eq(accountLinkTokens.initiatorCustomerId, telegramCustomer.id));
    await tx.delete(customers).where(eq(customers.id, telegramCustomer.id));

    return { targetCustomerId: webCustomer.id, merged: true };
  });
}

export async function redeemLinkCodeFromTelegramBot(
  db: AppDb,
  params: {
    rawCode: string;
    telegramUser: {
      id: number;
      firstName?: string;
      lastName?: string;
      username?: string;
    };
  }
): Promise<{ targetCustomerId: string; merged: boolean }> {
  const telegramUserId = String(params.telegramUser.id);
  const displayName =
    [params.telegramUser.firstName, params.telegramUser.lastName]
      .filter((part): part is string => Boolean(part && part.trim().length > 0))
      .join(' ')
      .trim() ||
    (params.telegramUser.username ? `@${params.telegramUser.username}` : 'Telegram Guest');

  const tgCustomerId = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        identityId: authIdentities.id,
        customerId: authIdentities.customerId
      })
      .from(authIdentities)
      .where(
        and(
          eq(authIdentities.provider, 'telegram'),
          eq(authIdentities.providerUserId, telegramUserId)
        )
      )
      .limit(1);

    if (existing) {
      await tx
        .update(authIdentities)
        .set({
          telegramUsername: params.telegramUser.username ?? null,
          allowsWriteToPm: true,
          updatedAt: new Date()
        })
        .where(eq(authIdentities.id, existing.identityId));
      return existing.customerId;
    }

    const [createdCustomer] = await tx
      .insert(customers)
      .values({ displayName })
      .returning({ id: customers.id });

    if (!createdCustomer) {
      throw new Error('Failed to create Telegram customer record.');
    }

    await tx.insert(authIdentities).values({
      customerId: createdCustomer.id,
      provider: 'telegram',
      providerUserId: telegramUserId,
      telegramUsername: params.telegramUser.username ?? null,
      allowsWriteToPm: true
    });

    return createdCustomer.id;
  });

  return redeemAccountLinkCode(db, {
    rawCode: params.rawCode,
    redeemerCustomerId: tgCustomerId,
    redeemerPlatform: 'telegram'
  });
}

export async function unlinkTelegramAccount(
  db: AppDb,
  params: {
    customerId: string;
  }
): Promise<{ customerId: string }> {
  return db.transaction(async (tx) => {
    const [customerRow] = await tx
      .select({
        id: customers.id,
        displayName: customers.displayName,
        betterAuthUserId: customers.betterAuthUserId
      })
      .from(customers)
      .where(eq(customers.id, params.customerId))
      .limit(1);

    if (!customerRow) {
      throw notFound('CUSTOMER_NOT_FOUND', 'Customer account not found.');
    }

    if (!customerRow.betterAuthUserId) {
      throw badRequest(
        'WEB_ACCOUNT_REQUIRED',
        'A linked Web account is required before unlinking Telegram.'
      );
    }

    const [tgIdentity] = await tx
      .select({
        id: authIdentities.id,
        telegramUsername: authIdentities.telegramUsername
      })
      .from(authIdentities)
      .where(
        and(eq(authIdentities.customerId, customerRow.id), eq(authIdentities.provider, 'telegram'))
      )
      .limit(1);

    if (!tgIdentity) {
      throw badRequest('TELEGRAM_NOT_LINKED', 'No Telegram account is currently linked.');
    }

    const detachedDisplayName = tgIdentity.telegramUsername
      ? `@${tgIdentity.telegramUsername}`
      : customerRow.displayName || 'Telegram Guest';

    const [detachedCustomer] = await tx
      .insert(customers)
      .values({
        displayName: detachedDisplayName,
        betterAuthUserId: null
      })
      .returning({ id: customers.id });

    if (!detachedCustomer) {
      throw new Error('Failed to create detached customer profile for Telegram identity.');
    }

    await tx
      .update(authIdentities)
      .set({
        customerId: detachedCustomer.id,
        updatedAt: new Date()
      })
      .where(eq(authIdentities.id, tgIdentity.id));

    await tx
      .delete(sessions)
      .where(and(eq(sessions.customerId, customerRow.id), eq(sessions.platform, 'telegram')));

    await tx
      .delete(accountLinkTokens)
      .where(
        and(
          eq(accountLinkTokens.initiatorCustomerId, customerRow.id),
          isNull(accountLinkTokens.consumedAt)
        )
      );

    return { customerId: customerRow.id };
  });
}

export function normalizePhoneNumber(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return trimmed;
  if (!trimmed.startsWith('+') && /^\d/.test(trimmed)) {
    return `+${trimmed}`;
  }
  return trimmed;
}

export async function upsertTelegramCustomer(
  db: AppDb,
  telegramUser: {
    telegramUserId: string;
    displayName: string;
    username?: string;
    photoUrl?: string | null;
    allowsWriteToPm: boolean;
  }
): Promise<{ customerId: string; phone: string | null }> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [existing] = await tx
      .select({
        identityId: authIdentities.id,
        customerId: customers.id,
        phone: customers.phone,
        avatarUrl: customers.avatarUrl,
        betterAuthUserId: customers.betterAuthUserId
      })
      .from(authIdentities)
      .innerJoin(customers, eq(authIdentities.customerId, customers.id))
      .where(
        and(
          eq(authIdentities.provider, 'telegram'),
          eq(authIdentities.providerUserId, telegramUser.telegramUserId)
        )
      )
      .limit(1);

    const normalizedPhotoUrl = telegramUser.photoUrl?.trim() || null;

    if (existing) {
      await tx
        .update(authIdentities)
        .set({
          telegramUsername: telegramUser.username ?? null,
          allowsWriteToPm: telegramUser.allowsWriteToPm,
          updatedAt: now
        })
        .where(eq(authIdentities.id, existing.identityId));

      if (!existing.avatarUrl && normalizedPhotoUrl) {
        await tx
          .update(customers)
          .set({ avatarUrl: normalizedPhotoUrl, updatedAt: now })
          .where(eq(customers.id, existing.customerId));
      }

      let resolvedPhone = existing.phone;
      if (existing.betterAuthUserId) {
        const [linkedUser] = await tx
          .select({ phone: authUsers.phone, image: authUsers.image })
          .from(authUsers)
          .where(eq(authUsers.id, existing.betterAuthUserId))
          .limit(1);
        if (!resolvedPhone) {
          resolvedPhone = linkedUser?.phone ?? null;
        }
        if (linkedUser && !linkedUser.image && normalizedPhotoUrl) {
          await tx
            .update(authUsers)
            .set({ image: normalizedPhotoUrl, updatedAt: now })
            .where(eq(authUsers.id, existing.betterAuthUserId));
        }
      }

      return {
        customerId: existing.customerId,
        phone: resolvedPhone
      };
    }

    const [created] = await tx
      .insert(customers)
      .values({
        displayName: telegramUser.displayName,
        ...(normalizedPhotoUrl ? { avatarUrl: normalizedPhotoUrl } : {})
      })
      .returning({ id: customers.id });

    if (!created) {
      throw new Error('Failed to create Telegram customer.');
    }

    await tx.insert(authIdentities).values({
      customerId: created.id,
      provider: 'telegram',
      providerUserId: telegramUser.telegramUserId,
      telegramUsername: telegramUser.username ?? null,
      allowsWriteToPm: telegramUser.allowsWriteToPm
    });

    return {
      customerId: created.id,
      phone: null
    };
  });
}

export async function approveTelegramWebLoginToken(
  db: AppDb,
  params: {
    rawToken: string;
    telegramUser: {
      id: number;
      firstName?: string;
      lastName?: string;
      username?: string;
      photoUrl?: string | null;
    };
  }
): Promise<{ customerId: string; phone: string | null }> {
  const tokenHash = hashToken(params.rawToken.trim());
  const now = new Date();

  const [tokenRow] = await db
    .select()
    .from(telegramLoginTokens)
    .where(eq(telegramLoginTokens.tokenHash, tokenHash))
    .limit(1);

  if (!tokenRow || tokenRow.consumedAt !== null || tokenRow.expiresAt <= now) {
    throw badRequest(
      'INVALID_OR_EXPIRED_LOGIN_TOKEN',
      'This sign-in link has expired. Return to the website and click Continue with Telegram again.'
    );
  }

  const displayName =
    [params.telegramUser.firstName, params.telegramUser.lastName]
      .filter((part): part is string => Boolean(part && part.trim().length > 0))
      .join(' ')
      .trim() ||
    (params.telegramUser.username ? `@${params.telegramUser.username}` : 'Telegram Guest');

  const resolved = await upsertTelegramCustomer(db, {
    telegramUserId: String(params.telegramUser.id),
    displayName,
    username: params.telegramUser.username,
    photoUrl: params.telegramUser.photoUrl,
    allowsWriteToPm: true
  });

  const [approved] = await db
    .update(telegramLoginTokens)
    .set({
      customerId: resolved.customerId,
      approvedAt: now
    })
    .where(
      and(
        eq(telegramLoginTokens.id, tokenRow.id),
        isNull(telegramLoginTokens.consumedAt),
        gt(telegramLoginTokens.expiresAt, now)
      )
    )
    .returning({ id: telegramLoginTokens.id });

  if (!approved) {
    throw badRequest(
      'INVALID_OR_EXPIRED_LOGIN_TOKEN',
      'This sign-in link has expired or was already used.'
    );
  }

  return resolved;
}

export async function saveTelegramVerifiedPhone(
  db: AppDb,
  params: {
    telegramUserId: string;
    phoneNumber: string;
    firstName?: string;
    lastName?: string;
    username?: string;
  }
): Promise<{ customerId: string; phone: string }> {
  const normalizedPhone = normalizePhoneNumber(params.phoneNumber);
  const parsedPhone = phoneSchema.safeParse(normalizedPhone);
  if (!parsedPhone.success) {
    throw badRequest(
      'INVALID_PHONE_NUMBER',
      parsedPhone.error.issues[0]?.message ?? 'Invalid phone number.'
    );
  }
  const validatedPhone = parsedPhone.data;

  const displayName =
    [params.firstName, params.lastName]
      .filter((part): part is string => Boolean(part && part.trim().length > 0))
      .join(' ')
      .trim() ||
    (params.username ? `@${params.username}` : 'Telegram Guest');

  const { customerId } = await upsertTelegramCustomer(db, {
    telegramUserId: params.telegramUserId,
    displayName,
    username: params.username,
    allowsWriteToPm: true
  });

  const now = new Date();
  const [customerRow] = await db
    .update(customers)
    .set({ phone: validatedPhone, updatedAt: now })
    .where(eq(customers.id, customerId))
    .returning({ betterAuthUserId: customers.betterAuthUserId });

  if (customerRow?.betterAuthUserId) {
    await db
      .update(authUsers)
      .set({ phone: validatedPhone, updatedAt: now })
      .where(eq(authUsers.id, customerRow.betterAuthUserId));
  }

  return {
    customerId,
    phone: validatedPhone
  };
}
