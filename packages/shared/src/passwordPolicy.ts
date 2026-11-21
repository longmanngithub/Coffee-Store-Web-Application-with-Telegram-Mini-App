export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password1',
  'password12',
  'password123',
  'password1234',
  'password123!',
  'p@ssword123',
  '1234567890',
  '12345678901',
  '123456789012',
  'qwerty1234',
  'qwerty12345',
  'qwertyuiop',
  'letmein123',
  'welcome123',
  'welcome123!',
  'admin12345',
  'admin12345!',
  'changeme123',
  'iloveyou12',
  'abc1234567',
  'kampotcoffee',
  'coffee1234',
  'coffee12345'
]);

export interface PasswordChecks {
  minLength: boolean;
  maxLength: boolean;
  hasLower: boolean;
  hasUpper: boolean;
  hasDigit: boolean;
  hasSymbol: boolean;
  hasEnoughClasses: boolean;
  notCommon: boolean;
  notContainingEmail: boolean;
  notRepeatedChars: boolean;
}

export interface PasswordStrengthEvaluation {
  valid: boolean;
  score: 0 | 1 | 2 | 3;
  label: 'Too weak' | 'Weak' | 'Fair' | 'Strong';
  checks: PasswordChecks;
  error: string | null;
}

export function evaluatePasswordStrength(
  password: string,
  context: { email?: string | null } = {}
): PasswordStrengthEvaluation {
  const minLength = password.length >= PASSWORD_MIN_LENGTH;
  const maxLength = password.length <= PASSWORD_MAX_LENGTH;
  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  const classCount = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  const hasEnoughClasses = classCount >= 3;

  const normalized = password.trim().toLowerCase();
  const notCommon = normalized.length === 0 || !COMMON_WEAK_PASSWORDS.has(normalized);
  const notRepeatedChars = password.length === 0 || !/^(.)\1+$/.test(password);

  let notContainingEmail = true;
  if (context.email && password.length > 0) {
    const localPart = context.email.trim().toLowerCase().split('@')[0] ?? '';
    if (localPart.length >= 4 && normalized.includes(localPart)) {
      notContainingEmail = false;
    }
  }

  let error: string | null = null;
  if (!minLength) {
    error = `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;
  } else if (!maxLength) {
    error = `Password must be at most ${PASSWORD_MAX_LENGTH} characters long.`;
  } else if (!notRepeatedChars || !notCommon) {
    error = 'Choose a less predictable password.';
  } else if (!notContainingEmail) {
    error = 'Password must not contain your email address.';
  } else if (!hasEnoughClasses) {
    error =
      'Include at least 3 of: uppercase letter, lowercase letter, number, and symbol.';
  }

  const valid = error === null;

  let score: 0 | 1 | 2 | 3 = 0;
  if (password.length > 0) {
    if (!minLength || !notCommon || !notRepeatedChars || !notContainingEmail) {
      score = 0;
    } else if (!hasEnoughClasses) {
      score = 1;
    } else if (password.length >= 14 && classCount === 4) {
      score = 3;
    } else if (password.length >= 12 || classCount === 4) {
      score = 3;
    } else {
      score = 2;
    }
  }

  const label: PasswordStrengthEvaluation['label'] =
    score === 3 ? 'Strong' : score === 2 ? 'Fair' : score === 1 ? 'Weak' : 'Too weak';

  return {
    valid,
    score,
    label,
    checks: {
      minLength,
      maxLength,
      hasLower,
      hasUpper,
      hasDigit,
      hasSymbol,
      hasEnoughClasses,
      notCommon,
      notContainingEmail,
      notRepeatedChars
    },
    error
  };
}

export function validatePasswordStrength(
  password: string,
  context: { email?: string | null } = {}
): { ok: true } | { ok: false; message: string } {
  const result = evaluatePasswordStrength(password, context);
  if (result.valid) {
    return { ok: true };
  }
  return { ok: false, message: result.error ?? 'Password does not meet security requirements.' };
}
