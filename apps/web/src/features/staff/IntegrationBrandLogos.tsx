import { Plug } from 'lucide-react';

interface IntegrationBrandLogoProps {
  provider: string;
  size?: 'sm' | 'md';
}

/**
 * Official SVG brand emblems for each modular integration provider.
 */
export function IntegrationBrandLogo({ provider, size = 'md' }: IntegrationBrandLogoProps) {
  const boxClass =
    size === 'sm'
      ? 'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg overflow-hidden'
      : 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl overflow-hidden shadow-sm';

  switch (provider) {
    case 'stripe':
      return (
        <span
          className={boxClass}
          style={{ backgroundColor: '#635BFF' }}
          aria-hidden="true"
          data-brand-logo="stripe"
        >
          <svg
            viewBox="0 0 32 32"
            className={size === 'sm' ? 'h-4 w-4' : 'h-6 w-6'}
            fill="none"
          >
            <path
              fill="#FFFFFF"
              fillRule="evenodd"
              clipRule="evenodd"
              d="M15.1 12.16c0-.94.77-1.3 2.05-1.3 1.83 0 4.14.55 5.97 1.54V6.76c-2-.79-3.98-1.1-5.97-1.1-4.88 0-8.12 2.55-8.12 6.8 0 6.64 9.14 5.58 9.14 8.44 0 1.11-.97 1.47-2.32 1.47-2.01 0-4.58-.83-6.62-1.94v5.72c2.25.97 4.53 1.38 6.62 1.38 5 0 8.44-2.47 8.44-6.78-.02-7.17-9.19-5.9-9.19-8.59Z"
            />
          </svg>
        </span>
      );

    case 'cutluy':
      return (
        <span
          className={boxClass}
          style={{ backgroundColor: '#E1232E' }}
          aria-hidden="true"
          data-brand-logo="cutluy"
        >
          <svg
            viewBox="0 0 40 40"
            className={size === 'sm' ? 'h-5 w-5' : 'h-8 w-8'}
            fill="none"
          >
            {/* Official Bakong KHQR crimson badge with stylized QR corner & KHQR emblem */}
            <rect x="3" y="3" width="34" height="34" rx="7" fill="#E1232E" />
            <path d="M37 15V30C37 33.866 33.866 37 30 37H25L37 15Z" fill="#B91C24" opacity="0.55" />
            <rect x="7" y="7" width="8.5" height="8.5" rx="2" stroke="#FFFFFF" strokeWidth="2" />
            <rect x="9.75" y="9.75" width="3" height="3" rx="0.6" fill="#FFFFFF" />
            <rect x="24.5" y="7" width="8.5" height="8.5" rx="2" stroke="#FFFFFF" strokeWidth="2" />
            <rect x="27.25" y="9.75" width="3" height="3" rx="0.6" fill="#FFFFFF" />
            <text
              x="20"
              y="30.5"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="9.5"
              fontWeight="800"
              fontFamily="system-ui, -apple-system, sans-serif"
              letterSpacing="0.4"
            >
              KHQR
            </text>
          </svg>
        </span>
      );

    case 'telegram':
      return (
        <span
          className={boxClass}
          style={{
            background: 'linear-gradient(180deg, #37AEE2 0%, #1E96C8 100%)'
          }}
          aria-hidden="true"
          data-brand-logo="telegram"
        >
          <svg
            viewBox="0 0 24 24"
            className={size === 'sm' ? 'h-4 w-4' : 'h-6 w-6'}
            fill="none"
          >
            <path
              fill="#FFFFFF"
              d="M20.665 3.717 2.935 10.554c-1.21.486-1.203 1.161-.222 1.462l4.552 1.42 10.532-6.645c.498-.303.953-.14.579.192l-8.533 7.701-.314 4.692c.46 0 .663-.211.921-.46l2.211-2.15 4.599 3.397c.848.467 1.457.227 1.668-.785l3.019-14.228c.309-1.239-.473-1.8-1.282-1.434Z"
            />
          </svg>
        </span>
      );

    case 'gmail_smtp':
      return (
        <span
          className={`${boxClass} border`}
          style={{
            backgroundColor: '#FFFFFF',
            borderColor: 'var(--border-subtle)'
          }}
          aria-hidden="true"
          data-brand-logo="gmail_smtp"
        >
          <svg
            viewBox="0 0 48 48"
            className={size === 'sm' ? 'h-4 w-4' : 'h-7 w-7'}
            fill="none"
          >
            <path
              fill="#4285F4"
              d="M8 38h6V23.5L5.5 17.1V35.5A2.5 2.5 0 0 0 8 38Z"
            />
            <path
              fill="#34A853"
              d="M34 38h6a2.5 2.5 0 0 0 2.5-2.5V17.1L34 23.5V38Z"
            />
            <path
              fill="#FBBC04"
              d="M34 14.5V23.5l8.5-6.4v-3.4c0-3.1-3.5-4.9-6-3L34 14.5Z"
            />
            <path
              fill="#EA4335"
              d="M14 23.5V14.5l10 7.5 10-7.5V23.5L24 31l-10-7.5Z"
            />
            <path
              fill="#C5221F"
              d="M5.5 13.7v3.4l8.5 6.4V14.5l-2.5-1.8c-2.5-1.9-6-.1-6 3Z"
            />
          </svg>
        </span>
      );

    case 'supabase_storage':
      return (
        <span
          className={boxClass}
          style={{ backgroundColor: '#171717' }}
          aria-hidden="true"
          data-brand-logo="supabase_storage"
        >
          <svg
            viewBox="0 0 109 113"
            className={size === 'sm' ? 'h-4 w-4' : 'h-6 w-6'}
            fill="none"
          >
            <path
              d="M63.708 110.284c-2.86 3.601-8.658 1.628-8.727-2.97l-1.007-67.251h45.22c8.19 0 12.758 9.46 7.665 15.874l-43.151 54.347Z"
              fill="#3ECF8E"
            />
            <path
              d="M63.708 110.284c-2.86 3.601-8.658 1.628-8.727-2.97l-1.007-67.251h45.22c8.19 0 12.758 9.46 7.665 15.874l-43.151 54.347Z"
              fill="url(#sb_grad)"
              fillOpacity="0.3"
            />
            <path
              d="M45.317 2.071c2.86-3.601 8.657-1.628 8.726 2.97l.442 67.251H9.83c-8.19 0-12.759-9.46-7.665-15.875L45.317 2.071Z"
              fill="#3ECF8E"
            />
            <defs>
              <linearGradient id="sb_grad" x1="53.974" y1="54.974" x2="94.163" y2="71.829" gradientUnits="userSpaceOnUse">
                <stop stopColor="#1C1C1C" />
                <stop offset="1" stopColor="#3ECF8E" stopOpacity="0" />
              </linearGradient>
            </defs>
          </svg>
        </span>
      );

    case 'oauth_social':
      return (
        <span
          className={`${boxClass} border`}
          style={{
            backgroundColor: '#FFFFFF',
            borderColor: 'var(--border-subtle)'
          }}
          aria-hidden="true"
          data-brand-logo="oauth_social"
        >
          <span className="relative flex h-full w-full items-center justify-center">
            {/* Google G */}
            <svg
              viewBox="0 0 24 24"
              className={size === 'sm' ? 'h-3.5 w-3.5 -translate-x-0.5' : 'h-5 w-5 -translate-x-1.5 -translate-y-0.5'}
            >
              <path
                fill="#EA4335"
                d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.8-5.4 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.3 14.5 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z"
              />
              <path
                fill="#34A853"
                d="M3.6 7.4l3.2 2.4C7.7 7.8 9.7 6.5 12 6.5c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.8 14.5 2.9 12 2.9 8.2 2.9 5 5 3.6 7.4z"
              />
              <path
                fill="#FBBC05"
                d="M12 21.6c2.5 0 4.6-.8 6.1-2.3l-2.8-2.3c-.8.5-1.9.9-3.3.9-3.8 0-5.1-2.5-5.4-3.7l-3.2 2.5C4.8 19.4 8.1 21.6 12 21.6z"
              />
              <path
                fill="#4285F4"
                d="M21.2 12.2c0-.6-.1-1.1-.2-1.6H12v3.9h5.4c-.3 1.4-1.1 2.4-2.1 3.1l2.8 2.3c1.7-1.6 3.1-4 3.1-7.7z"
              />
            </svg>
            {/* Facebook f badge */}
            <svg
              viewBox="0 0 24 24"
              className={
                size === 'sm'
                  ? 'absolute bottom-0.5 right-0.5 h-3 w-3 rounded-full bg-white'
                  : 'absolute bottom-1.5 right-1.5 h-4 w-4 rounded-full bg-white ring-1 ring-white'
              }
            >
              <path
                fill="#1877F2"
                d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.97h-1.513c-1.491 0-1.956.93-1.956 1.886v2.268h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z"
              />
            </svg>
          </span>
        </span>
      );

    case 'automation_security':
      return (
        <span
          className={boxClass}
          style={{ backgroundColor: '#0A0A0A' }}
          aria-hidden="true"
          data-brand-logo="automation_security"
        >
          {/* Official Vercel triangle + Supabase Keep-Alive green status beacon */}
          <span className="relative flex h-full w-full items-center justify-center">
            <svg
              viewBox="0 0 76 65"
              className={size === 'sm' ? 'h-3 w-3.5' : 'h-5 w-5'}
              fill="#FFFFFF"
            >
              <path d="M37.5274 0L75.0548 65H0L37.5274 0Z" />
            </svg>
            <span
              className={
                size === 'sm'
                  ? 'absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full'
                  : 'absolute bottom-2 right-2 h-2.5 w-2.5 rounded-full ring-2 ring-[#0A0A0A]'
              }
              style={{ backgroundColor: '#3ECF8E' }}
            />
          </span>
        </span>
      );

    default:
      return (
        <span
          className={boxClass}
          style={{
            backgroundColor: 'var(--accent-tint)',
            color: 'var(--accent-primary)'
          }}
          aria-hidden="true"
          data-brand-logo={provider}
        >
          <Plug className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5'} />
        </span>
      );
  }
}
