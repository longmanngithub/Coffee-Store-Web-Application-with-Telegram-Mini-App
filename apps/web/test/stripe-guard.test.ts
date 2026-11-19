import { describe, expect, it } from 'vitest';
import { validatePublishableKey } from '../src/lib/stripe.js';

describe('validatePublishableKey sandbox guard', () => {
  it('blocks live publishable keys starting with pk_live_', () => {
    expect(validatePublishableKey('pk_live_12345')).toEqual({
      status: 'blocked_live_key'
    });
  });

  it('flags missing or placeholder keys as placeholder', () => {
    expect(validatePublishableKey(undefined)).toEqual({ status: 'placeholder' });
    expect(validatePublishableKey('')).toEqual({ status: 'placeholder' });
    expect(validatePublishableKey('pk_test_local_dev_placeholder')).toEqual({
      status: 'placeholder'
    });
    expect(validatePublishableKey('pk_test_replace_with_sandbox_publishable_key')).toEqual({
      status: 'placeholder'
    });
  });

  it('accepts valid Stripe Sandbox pk_test_ keys', () => {
    expect(validatePublishableKey('pk_test_51AbCdEfGhIjKlMnOp')).toEqual({
      status: 'ready',
      key: 'pk_test_51AbCdEfGhIjKlMnOp'
    });
  });
});
