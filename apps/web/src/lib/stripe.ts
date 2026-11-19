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

export function getStripePromise(): {
  validation: StripeKeyValidation;
  stripePromise: Promise<Stripe | null> | null;
} {
  const validation = validatePublishableKey(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY);
  if (validation.status !== 'ready') {
    return { validation, stripePromise: null };
  }

  if (!cachedPromise || cachedKey !== validation.key) {
    cachedKey = validation.key;
    cachedPromise = loadStripe(validation.key);
  }
  return { validation, stripePromise: cachedPromise };
}

export function getStripeAppearance(scheme: AppearanceScheme): Appearance {
  if (scheme === 'dark') {
    return {
      theme: 'night',
      variables: {
        colorPrimary: '#7EB89E',
        colorBackground: '#1E1B18',
        colorText: '#F2EDE4',
        colorTextSecondary: '#B5ACA0',
        colorDanger: '#EB7B72',
        borderRadius: '10px',
        fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif'
      },
      rules: {
        '.Input': {
          backgroundColor: '#2A2621',
          border: '1px solid #3A342E'
        }
      }
    };
  }

  return {
    theme: 'stripe',
    variables: {
      colorPrimary: '#2C4A3E',
      colorBackground: '#FFFFFF',
      colorText: '#1C1915',
      colorTextSecondary: '#595247',
      colorDanger: '#A63229',
      borderRadius: '10px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif'
    },
    rules: {
      '.Input': {
        backgroundColor: '#FAF9F6',
        border: '1px solid #DDD7CB'
      }
    }
  };
}
