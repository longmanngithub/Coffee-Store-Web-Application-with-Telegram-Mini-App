import { Check, Circle } from 'lucide-react';
import { evaluatePasswordStrength, PASSWORD_MIN_LENGTH } from '@coffee/shared';

export function PasswordStrengthMeter({
  password,
  email
}: {
  password: string;
  email?: string;
}) {
  if (!password) {
    return (
      <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
        Use at least {PASSWORD_MIN_LENGTH} characters with 3 of: uppercase, lowercase, number, or symbol.
      </p>
    );
  }

  const evaluation = evaluatePasswordStrength(password, { email });
  const activeColor =
    evaluation.score === 3
      ? 'var(--signal-ready)'
      : evaluation.score === 2
        ? 'var(--signal-preparing)'
        : 'var(--signal-danger)';

  const rules = [
    {
      key: 'len',
      ok: evaluation.checks.minLength && evaluation.checks.maxLength,
      label: `${PASSWORD_MIN_LENGTH}+ characters`
    },
    {
      key: 'classes',
      ok: evaluation.checks.hasEnoughClasses,
      label: '3 of: A-Z, a-z, 0-9, symbol'
    },
    {
      key: 'predictable',
      ok:
        evaluation.checks.notCommon &&
        evaluation.checks.notRepeatedChars &&
        evaluation.checks.notContainingEmail,
      label: 'Not common or containing email'
    }
  ];

  return (
    <div className="space-y-2 pt-0.5" aria-live="polite">
      <div className="flex items-center justify-between gap-2 text-[0.75rem]">
        <span style={{ color: 'var(--text-secondary)' }}>Password strength</span>
        <span className="font-semibold" style={{ color: activeColor }}>
          {evaluation.label}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5" aria-hidden="true">
        {[1, 2, 3].map((segment) => (
          <span
            key={segment}
            className="h-1.5 rounded-full transition-colors duration-200"
            style={{
              backgroundColor:
                evaluation.score >= segment ? activeColor : 'var(--bg-subtle)'
            }}
          />
        ))}
      </div>

      <ul className="space-y-1 text-[0.75rem]">
        {rules.map((rule) => (
          <li
            key={rule.key}
            className="flex items-center gap-1.5"
            style={{
              color: rule.ok ? 'var(--signal-ready)' : 'var(--text-secondary)'
            }}
          >
            {rule.ok ? (
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Circle className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
            )}
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
