import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins/admin';
import { eq } from 'drizzle-orm';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type AuthMethodType
} from '@coffee/shared';
import type { AppEnv } from '../config/env.js';
import type { AppDb } from '../db/client.js';
import {
  authAccounts,
  authSessions,
  authUsers,
  authVerifications,
  customers
} from '../db/schema.js';
import type { EmailSender } from './email.js';

export function createBetterAuth(db: AppDb, env: AppEnv, emailSender: EmailSender) {
  const googleEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  const facebookEnabled = Boolean(env.FACEBOOK_CLIENT_ID && env.FACEBOOK_CLIENT_SECRET);

  const trustedOriginSet = new Set<string>(env.FRONTEND_ORIGINS);
  if (env.NODE_ENV === 'test') {
    trustedOriginSet.add('http://localhost');
    trustedOriginSet.add('http://localhost:80');
  }

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: authUsers,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications
      }
    }),
    secret: env.BETTER_AUTH_SECRET,
    basePath: '/api/auth',
    ...(env.BETTER_AUTH_URL ? { baseURL: env.BETTER_AUTH_URL } : {}),
    trustedOrigins: Array.from(trustedOriginSet),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      autoSignIn: true,
      requireEmailVerification: false,
      resetPasswordTokenExpiresIn: 60 * 30,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await emailSender.sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          resetUrl: url
        });
      }
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await emailSender.sendVerificationEmail({
          to: user.email,
          name: user.name,
          verifyUrl: url
        });
      }
    },
    ...(googleEnabled || facebookEnabled
      ? {
          socialProviders: {
            ...(googleEnabled
              ? {
                  google: {
                    clientId: env.GOOGLE_CLIENT_ID!,
                    clientSecret: env.GOOGLE_CLIENT_SECRET!
                  }
                }
              : {}),
            ...(facebookEnabled
              ? {
                  facebook: {
                    clientId: env.FACEBOOK_CLIENT_ID!,
                    clientSecret: env.FACEBOOK_CLIENT_SECRET!
                  }
                }
              : {})
          }
        }
      : {}),
    user: {
      additionalFields: {
        phone: {
          type: 'string',
          required: false,
          input: true
        }
      }
    },
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ['google']
      }
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60
      }
    },
    advanced: {
      useSecureCookies: env.COOKIE_SECURE,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.COOKIE_SECURE
      }
    },
    plugins: [
      admin({
        defaultRole: 'customer',
        adminRoles: ['admin']
      })
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            const role = (user as { role?: string }).role ?? 'customer';
            if (role !== 'customer') {
              return;
            }
            const phone = (user as { phone?: string | null }).phone ?? null;
            await ensureCustomerForBetterAuthUser(db, {
              id: user.id,
              name: user.name,
              phone
            });
          }
        }
      }
    }
  });
}

export type BetterAuthInstance = ReturnType<typeof createBetterAuth>;

export async function ensureCustomerForBetterAuthUser(
  db: AppDb,
  user: { id: string; name?: string | null; email?: string | null; phone?: string | null }
): Promise<typeof customers.$inferSelect> {
  const [existing] = await db
    .select()
    .from(customers)
    .where(eq(customers.betterAuthUserId, user.id))
    .limit(1);

  if (existing) {
    return existing;
  }

  const displayName = user.name?.trim() || user.email?.trim() || 'Coffee Guest';
  await db
    .insert(customers)
    .values({
      betterAuthUserId: user.id,
      displayName,
      phone: user.phone ?? null
    })
    .onConflictDoNothing({ target: customers.betterAuthUserId });

  const [created] = await db
    .select()
    .from(customers)
    .where(eq(customers.betterAuthUserId, user.id))
    .limit(1);

  if (!created) {
    throw new Error(`Failed to resolve customer record for Better Auth user ${user.id}`);
  }

  return created;
}

export function mapProviderIdsToAuthMethods(
  providerIds: string[],
  hasTelegram: boolean
): AuthMethodType[] {
  const methods = new Set<AuthMethodType>();
  for (const providerId of providerIds) {
    if (providerId === 'credential') methods.add('email');
    else if (providerId === 'google') methods.add('google');
    else if (providerId === 'facebook') methods.add('facebook');
  }
  if (hasTelegram) {
    methods.add('telegram');
  }
  return Array.from(methods);
}

export async function loadCustomerAuthMethods(
  db: AppDb,
  betterAuthUserId: string | null,
  hasTelegram: boolean
): Promise<AuthMethodType[]> {
  if (!betterAuthUserId) {
    return hasTelegram ? ['telegram'] : [];
  }

  const rows = await db
    .select({ providerId: authAccounts.providerId })
    .from(authAccounts)
    .where(eq(authAccounts.userId, betterAuthUserId));

  return mapProviderIdsToAuthMethods(
    rows.map((r) => r.providerId),
    hasTelegram
  );
}

export async function hashBetterAuthPassword(
  betterAuth: BetterAuthInstance,
  password: string
): Promise<string> {
  const ctx = await betterAuth.$context;
  return ctx.password.hash(password);
}

export async function deleteBetterAuthSessionsForUser(
  db: AppDb,
  userId: string
): Promise<void> {
  await db.delete(authSessions).where(eq(authSessions.userId, userId));
}
