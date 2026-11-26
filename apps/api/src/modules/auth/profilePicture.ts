import { and, eq } from 'drizzle-orm';
import type { ThirdPartyAuthProvider } from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { authAccounts, authIdentities, authUsers, customers } from '../../db/schema.js';
import { AppError, badRequest } from '../../lib/errors.js';
import { resolveAvatarImagePath } from '../../lib/storage.js';

const THIRD_PARTY_OAUTH_PROVIDERS = new Set<ThirdPartyAuthProvider>(['google', 'facebook']);
const MAX_TELEGRAM_AVATAR_BYTES = 2 * 1024 * 1024;

export interface ThirdPartyPictureDeps {
  fetchImpl?: typeof fetch;
  getTelegramPhotoDataUrl?: (telegramUserId: string) => Promise<string | null>;
}

export function isHttpsImageUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function extractPictureFromJwtIdToken(idToken: string | null | undefined): string | null {
  if (!idToken) return null;
  const parts = idToken.split('.');
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const claims = JSON.parse(payloadJson) as Record<string, unknown>;
    if (typeof claims.picture === 'string') {
      return isHttpsImageUrl(claims.picture);
    }
  } catch {
    return null;
  }
  return null;
}

export async function fetchGoogleProfilePictureUrl(
  params: { accessToken?: string | null; idToken?: string | null },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  if (params.accessToken) {
    try {
      const res = await fetchImpl('https://www.googleapis.com/oauth2/v3/userinfo', {
        method: 'GET',
        headers: {
          authorization: `Bearer ${params.accessToken}`
        },
        signal: AbortSignal.timeout(5000)
      });
      if (res.ok) {
        const json = (await res.json()) as { picture?: unknown };
        if (typeof json.picture === 'string') {
          const valid = isHttpsImageUrl(json.picture);
          if (valid) return valid;
        }
      }
    } catch {
      // Fallback to ID token claim below when network/token fails
    }
  }

  return extractPictureFromJwtIdToken(params.idToken);
}

export async function fetchFacebookProfilePictureUrl(
  params: { accessToken?: string | null; accountId?: string | null },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  if (params.accessToken) {
    try {
      const url = `https://graph.facebook.com/me?fields=picture.width(512).height(512)&access_token=${encodeURIComponent(
        params.accessToken
      )}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: AbortSignal.timeout(5000)
      });
      if (res.ok) {
        const json = (await res.json()) as {
          picture?: { data?: { url?: unknown; is_silhouette?: unknown } };
        };
        const picData = json.picture?.data;
        if (picData && typeof picData.url === 'string' && picData.is_silhouette !== true) {
          const valid = isHttpsImageUrl(picData.url);
          if (valid) return valid;
        }
      }
    } catch {
      // Fallback below
    }
  }

  if (params.accountId) {
    try {
      const url = `https://graph.facebook.com/${encodeURIComponent(
        params.accountId
      )}/picture?type=large&redirect=false`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: AbortSignal.timeout(5000)
      });
      if (res.ok) {
        const json = (await res.json()) as {
          data?: { url?: unknown; is_silhouette?: unknown };
        };
        if (json.data && typeof json.data.url === 'string' && json.data.is_silhouette !== true) {
          const valid = isHttpsImageUrl(json.data.url);
          if (valid) return valid;
        }
      }
    } catch {
      // Ignore transient lookup failure
    }
  }

  return null;
}

function detectImageMimeFromPath(filePath: string, headerType: string | null): string {
  const ct = headerType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (ct === 'image/png' || ct === 'image/webp' || ct === 'image/jpeg' || ct === 'image/gif') {
    return ct;
  }
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

export async function fetchTelegramBotProfilePhotoDataUrl(
  params: { telegramUserId: string; botToken: string },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  if (!params.botToken.trim()) return null;

  try {
    const photosRes = await fetchImpl(
      `https://api.telegram.org/bot${params.botToken}/getUserProfilePhotos`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          user_id: /^\d+$/.test(params.telegramUserId)
            ? Number(params.telegramUserId)
            : params.telegramUserId,
          limit: 1
        }),
        signal: AbortSignal.timeout(5000)
      }
    );
    if (!photosRes.ok) return null;

    const photosJson = (await photosRes.json()) as {
      ok?: boolean;
      result?: {
        photos?: Array<Array<{ file_id?: string; width?: number; file_size?: number }>>;
      };
    };
    const firstProfile = photosJson.result?.photos?.[0];
    if (!photosJson.ok || !firstProfile || firstProfile.length === 0) {
      return null;
    }

    const largest = firstProfile[firstProfile.length - 1];
    const fileId = largest?.file_id;
    if (!fileId) return null;

    const fileRes = await fetchImpl(
      `https://api.telegram.org/bot${params.botToken}/getFile`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ file_id: fileId }),
        signal: AbortSignal.timeout(5000)
      }
    );
    if (!fileRes.ok) return null;

    const fileJson = (await fileRes.json()) as {
      ok?: boolean;
      result?: { file_path?: string; file_size?: number };
    };
    const filePath = fileJson.result?.file_path;
    if (!fileJson.ok || !filePath) return null;

    if (fileJson.result?.file_size && fileJson.result.file_size > MAX_TELEGRAM_AVATAR_BYTES) {
      return null;
    }

    // Download bytes server-side and encode safely so the bot token is never exposed to clients.
    const downloadRes = await fetchImpl(
      `https://api.telegram.org/file/bot${params.botToken}/${filePath.replace(/^\/+/, '')}`,
      {
        method: 'GET',
        signal: AbortSignal.timeout(8000)
      }
    );
    if (!downloadRes.ok) return null;

    const bytes = Buffer.from(await downloadRes.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_TELEGRAM_AVATAR_BYTES) {
      return null;
    }

    const mimeType = detectImageMimeFromPath(filePath, downloadRes.headers.get('content-type'));
    return `data:${mimeType};base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}

export async function listConnectedThirdPartyProviders(
  db: AppDb,
  params: { customerId: string; betterAuthUserId: string | null }
): Promise<{
  isGuest: boolean;
  providers: ThirdPartyAuthProvider[];
  oauthAccounts: Array<typeof authAccounts.$inferSelect>;
  telegramUserId: string | null;
  customerAvatarUrl: string | null;
  userImage: string | null;
}> {
  const [customerRow] = await db
    .select({
      id: customers.id,
      isGuest: customers.isGuest,
      avatarUrl: customers.avatarUrl,
      betterAuthUserId: customers.betterAuthUserId
    })
    .from(customers)
    .where(eq(customers.id, params.customerId))
    .limit(1);

  if (!customerRow || customerRow.isGuest) {
    return {
      isGuest: Boolean(customerRow?.isGuest),
      providers: [],
      oauthAccounts: [],
      telegramUserId: null,
      customerAvatarUrl: customerRow?.avatarUrl ?? null,
      userImage: null
    };
  }

  const effectiveBaUserId = params.betterAuthUserId ?? customerRow.betterAuthUserId;

  const [accountRows, [tgIdentity], [baUser]] = await Promise.all([
    effectiveBaUserId
      ? db
          .select()
          .from(authAccounts)
          .where(eq(authAccounts.userId, effectiveBaUserId))
      : Promise.resolve([]),
    db
      .select({ providerUserId: authIdentities.providerUserId })
      .from(authIdentities)
      .where(
        and(eq(authIdentities.customerId, customerRow.id), eq(authIdentities.provider, 'telegram'))
      )
      .limit(1),
    effectiveBaUserId
      ? db
          .select({ image: authUsers.image })
          .from(authUsers)
          .where(eq(authUsers.id, effectiveBaUserId))
          .limit(1)
      : Promise.resolve([undefined])
  ]);

  const providers: ThirdPartyAuthProvider[] = [];
  const oauthAccounts: Array<typeof authAccounts.$inferSelect> = [];

  for (const acc of accountRows) {
    // Explicitly exclude local credential (email + password) accounts
    if (THIRD_PARTY_OAUTH_PROVIDERS.has(acc.providerId as ThirdPartyAuthProvider)) {
      const p = acc.providerId as ThirdPartyAuthProvider;
      oauthAccounts.push(acc);
      if (!providers.includes(p)) {
        providers.push(p);
      }
    }
  }

  if (tgIdentity?.providerUserId && !providers.includes('telegram')) {
    providers.push('telegram');
  }

  return {
    isGuest: false,
    providers,
    oauthAccounts,
    telegramUserId: tgIdentity?.providerUserId ?? null,
    customerAvatarUrl: customerRow.avatarUrl ?? null,
    userImage: baUser?.image ?? null
  };
}

export async function queryThirdPartyProfilePicture(
  db: AppDb,
  env: Pick<AppEnv, 'NODE_ENV' | 'TELEGRAM_BOT_TOKEN'>,
  params: {
    customerId: string;
    betterAuthUserId: string | null;
    provider?: ThirdPartyAuthProvider;
  },
  deps: ThirdPartyPictureDeps = {}
): Promise<{
  provider: ThirdPartyAuthProvider;
  imageUrl: string | null;
}> {
  const info = await listConnectedThirdPartyProviders(db, {
    customerId: params.customerId,
    betterAuthUserId: params.betterAuthUserId
  });

  if (info.isGuest || info.providers.length === 0) {
    throw new AppError(
      400,
      'THIRD_PARTY_AUTH_REQUIRED',
      'Profile picture queries are only available when signed in with a third-party provider (Google, Facebook, or Telegram). Local email and password accounts do not have a third-party profile picture.'
    );
  }

  const targetProvider = params.provider ?? info.providers[0]!;
  if (!info.providers.includes(targetProvider)) {
    throw badRequest(
      'THIRD_PARTY_PROVIDER_NOT_LINKED',
      `Your account is not linked with ${targetProvider}.`
    );
  }

  const fetchImpl = deps.fetchImpl ?? fetch;

  if (targetProvider === 'google') {
    const account = info.oauthAccounts.find((a) => a.providerId === 'google');
    const fetched =
      account && (env.NODE_ENV !== 'test' || deps.fetchImpl !== undefined || account.idToken)
        ? await fetchGoogleProfilePictureUrl(
            { accessToken: account.accessToken, idToken: account.idToken },
            fetchImpl
          )
        : null;
    const resolved = fetched ?? isHttpsImageUrl(info.userImage) ?? isHttpsImageUrl(info.customerAvatarUrl);
    return {
      provider: 'google',
      imageUrl: resolved
    };
  }

  if (targetProvider === 'facebook') {
    const account = info.oauthAccounts.find((a) => a.providerId === 'facebook');
    const fetched =
      account && (env.NODE_ENV !== 'test' || deps.fetchImpl !== undefined)
        ? await fetchFacebookProfilePictureUrl(
            { accessToken: account.accessToken, accountId: account.accountId },
            fetchImpl
          )
        : null;
    const resolved = fetched ?? isHttpsImageUrl(info.userImage) ?? isHttpsImageUrl(info.customerAvatarUrl);
    return {
      provider: 'facebook',
      imageUrl: resolved
    };
  }

  // Telegram
  let fetchedTelegram: string | null = null;
  if (info.telegramUserId) {
    if (deps.getTelegramPhotoDataUrl) {
      fetchedTelegram = await deps.getTelegramPhotoDataUrl(info.telegramUserId);
    } else if (
      env.TELEGRAM_BOT_TOKEN &&
      (env.NODE_ENV !== 'test' || deps.fetchImpl !== undefined)
    ) {
      fetchedTelegram = await fetchTelegramBotProfilePhotoDataUrl(
        { telegramUserId: info.telegramUserId, botToken: env.TELEGRAM_BOT_TOKEN },
        fetchImpl
      );
    }
  }

  const resolved = fetchedTelegram ?? info.customerAvatarUrl ?? info.userImage ?? null;
  return {
    provider: 'telegram',
    imageUrl: resolved
  };
}

export async function syncThirdPartyProfilePictureToAccount(
  db: AppDb,
  env: Pick<
    AppEnv,
    'NODE_ENV' | 'TELEGRAM_BOT_TOKEN' | 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET'
  >,
  params: {
    customerId: string;
    betterAuthUserId: string | null;
    provider?: ThirdPartyAuthProvider;
  },
  deps: ThirdPartyPictureDeps = {}
): Promise<{
  provider: ThirdPartyAuthProvider;
  imageUrl: string | null;
}> {
  const result = await queryThirdPartyProfilePicture(db, env, params, deps);
  if (!result.imageUrl) {
    return result;
  }

  // Inline data URLs (e.g. from Telegram Bot getFile) can be optimized/uploaded to Supabase Storage
  // while trusted external HTTPS OAuth avatar URLs are kept directly.
  const persistedImageUrl = result.imageUrl.startsWith('data:image/')
    ? await resolveAvatarImagePath(env, {
        userId: params.customerId,
        avatarUrl: result.imageUrl,
        skipUpload: env.NODE_ENV === 'test'
      })
    : result.imageUrl;

  if (!persistedImageUrl) {
    return { provider: result.provider, imageUrl: null };
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(customers)
      .set({ avatarUrl: persistedImageUrl, updatedAt: now })
      .where(eq(customers.id, params.customerId));

    if (params.betterAuthUserId) {
      await tx
        .update(authUsers)
        .set({ image: persistedImageUrl, updatedAt: now })
        .where(eq(authUsers.id, params.betterAuthUserId));
    }
  });

  return {
    provider: result.provider,
    imageUrl: persistedImageUrl
  };
}

export async function persistThirdPartyAvatarIfEmpty(
  db: AppDb,
  params: {
    customerId: string;
    betterAuthUserId?: string | null;
    avatarUrl: string | null | undefined;
  }
): Promise<void> {
  const normalized = params.avatarUrl?.trim();
  if (!normalized) return;

  const now = new Date();
  const [cust] = await db
    .select({
      id: customers.id,
      avatarUrl: customers.avatarUrl,
      betterAuthUserId: customers.betterAuthUserId
    })
    .from(customers)
    .where(eq(customers.id, params.customerId))
    .limit(1);

  if (!cust) return;

  if (!cust.avatarUrl) {
    await db
      .update(customers)
      .set({ avatarUrl: normalized, updatedAt: now })
      .where(eq(customers.id, cust.id));
  }

  const baUserId = params.betterAuthUserId ?? cust.betterAuthUserId;
  if (baUserId) {
    const [baUser] = await db
      .select({ image: authUsers.image })
      .from(authUsers)
      .where(eq(authUsers.id, baUserId))
      .limit(1);

    if (baUser && !baUser.image) {
      await db
        .update(authUsers)
        .set({ image: normalized, updatedAt: now })
        .where(eq(authUsers.id, baUserId));
    }
  }
}
