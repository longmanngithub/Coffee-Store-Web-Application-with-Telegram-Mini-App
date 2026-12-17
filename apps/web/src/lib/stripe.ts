import { loadStripe, type Appearance, type Stripe } from '@stripe/stripe-js';
import type { AppearanceScheme } from '../platform/types.js';

export type StripeKeyValidation =
  | { status: 'ready'; key: string }
  | { status: 'blocked_live_key' }
  | { status: 'placeholder' };

export function validatePublishableKey(rawKey: string | undefined): StripeKeyValidation {
  const key = rawKey?.trim() ?? '';
  if (key.startsWith('pk_live_')) {
    return { status: 'blocked_live_key' };
  }
  if (
    !key ||
    !key.startsWith('pk_test_') ||
    key.includes('placeholder') ||
    key.includes('replace_with')
  ) {
    return { status: 'placeholder' };
  }
  return { status: 'ready', key };
}

let cachedPromise: Promise<Stripe | null> | null = null;
let cachedKey: string | null = null;

export function getStripePromise(runtimeKey?: string | null): {
  validation: StripeKeyValidation;
  stripePromise: Promise<Stripe | null> | null;
} {
  const effectiveRawKey =
    runtimeKey?.trim() || import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
  const validation = validatePublishableKey(effectiveRawKey);
  if (validation.status !== 'ready') {
    return { validation, stripePromise: null };
  }

  if (!cachedPromise || cachedKey !== validation.key) {
    cachedKey = validation.key;
    cachedPromise = loadStripe(validation.key, {
      developerTools: {
        assistant: {
          enabled: import.meta.env.DEV
        }
      }
    });
  }
  return { validation, stripePromise: cachedPromise };
}

export function getStripeAppearance(scheme: AppearanceScheme): Appearance {
  if (scheme === 'dark') {
    return {
      theme: 'night',
      variables: {
        colorPrimary: '#1FA362',
        colorBackground: '#151C18',
        colorText: '#F2F6F3',
        colorTextSecondary: '#9FB0A5',
        colorDanger: '#F87171',
        borderRadius: '12px',
        fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif'
      },
      rules: {
        '.Input': {
          backgroundColor: '#1E2822',
          border: '1px solid rgba(242, 246, 243, 0.14)'
        }
      }
    };
  }

  return {
    theme: 'stripe',
    variables: {
      colorPrimary: '#007A3D',
      colorBackground: '#FFFFFF',
      colorText: '#161E19',
      colorTextSecondary: '#5E6B63',
      colorDanger: '#C53030',
      borderRadius: '12px',
      fontFamily: '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif'
    },
    rules: {
      '.Input': {
        backgroundColor: '#F9FAF8',
        border: '1px solid rgba(24, 32, 27, 0.12)'
      }
    }
  };
}
