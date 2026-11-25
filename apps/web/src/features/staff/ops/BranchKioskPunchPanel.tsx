import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Camera,
  Check,
  CheckCircle2,
  Coffee,
  Delete,
  KeyRound,
  LogIn,
  LogOut,
  Play,
  QrCode,
  RefreshCw,
  TabletSmartphone,
  Unlink
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { StaffTimeEntryDto, TimePunchType } from '@coffee/shared';
import { Button } from '../../../design-system/Button.js';
import { useToast } from '../../../design-system/ToastContext.js';
import { api } from '../../../lib/apiClient.js';
import { useI18n } from '../../../lib/i18n.js';
import { formatBranchIctTime, formatOpsError } from './opsShared.js';
import { PAIRED_KIOSK_STORAGE_KEY } from './SchedulesTab.js';

export function readPairedKioskToken(): string {
  try {
    return window.localStorage.getItem(PAIRED_KIOSK_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Back'] as const;

export function BranchKioskPunchPanel({
  active,
  onSuccessComplete,
  onCancel,
  onOneClickPair,
  oneClickPending = false,
  onPairedChange
}: {
  active: boolean;
  onSuccessComplete?: (entry: StaffTimeEntryDto) => void;
  onCancel?: () => void;
  onOneClickPair?: () => void;
  oneClickPending?: boolean;
  onPairedChange?: (token: string) => void;
}) {
  const { t } = useI18n();
  const { showToast } = useToast();

  const [pairedToken, setPairedToken] = useState<string>(() => readPairedKioskToken());
  const [pairingInput, setPairingInput] = useState('');
  const [showManualTokenInput, setShowManualTokenInput] = useState(false);
  const [kioskMode, setKioskMode] = useState<'pin' | 'qr'>('pin');
  const [selectedKioskMemberId, setSelectedKioskMemberId] = useState('');
  const [kioskShortCode, setKioskShortCode] = useState('');
  const [kioskPin, setKioskPin] = useState('');
  const [kioskQrToken, setKioskQrToken] = useState('');
  const [kioskPunchType, setKioskPunchType] = useState<TimePunchType>('clock_in');
  const [lastConfirmation, setLastConfirmation] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const terminalRosterQuery = useQuery({
    queryKey: ['staff-ops-kiosk-roster', pairedToken],
    queryFn: () => api.staffOps.getKioskTerminalRoster(pairedToken),
    enabled: active && Boolean(pairedToken),
    retry: false
  });

  const stopCamera = () => {
    setCameraActive(false);
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
  };

  const clearPersonalInputs = (keepMemberSelection = false) => {
    if (!keepMemberSelection) {
      setSelectedKioskMemberId('');
      setKioskShortCode('');
    }
    setKioskPin('');
    setKioskQrToken('');
    setCameraStatus(null);
    stopCamera();
  };

  useEffect(() => {
    if (!active) {
      stopCamera();
      return;
    }
    const stored = readPairedKioskToken();
    if (stored && stored !== pairedToken) {
      setPairedToken(stored);
    }
  }, [active, pairedToken]);

  useEffect(() => {
    if (!lastConfirmation) return;
    const timer = window.setTimeout(() => setLastConfirmation(null), 8000);
    return () => window.clearTimeout(timer);
  }, [lastConfirmation]);

  useEffect(() => {
    if (!cameraActive) return;
    let cancelled = false;
    let rafId = 0;

    const startScan = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof window === 'undefined' ||
        !('BarcodeDetector' in window)
      ) {
        setCameraStatus(
          'Live camera QR detection unsupported on this browser — use scanner or manual QR input below.'
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' }
        });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const BarcodeDetectorCtor = (window as unknown as {
          BarcodeDetector: new (opts: { formats: string[] }) => {
            detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>>;
          };
        }).BarcodeDetector;
        const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });

        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            const barcodes = await detector.detect(videoRef.current);
            const raw = barcodes.find((b) => Boolean(b.rawValue))?.rawValue?.trim();
            if (raw) {
              setKioskQrToken(raw);
              setCameraStatus('QR badge detected — verify punch action and submit.');
              stopCamera();
              return;
            }
          } catch {
            // keep scanning
          }
          rafId = requestAnimationFrame(() => void tick());
        };
        rafId = requestAnimationFrame(() => void tick());
      } catch {
        setCameraStatus('Camera permission denied or unavailable.');
      }
    };

    void startScan();
    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      stopCamera();
    };
  }, [cameraActive]);

  const saveTabletPairing = () => {
    const trimmed = pairingInput.trim();
    if (!trimmed) return;
    try {
      window.localStorage.setItem(PAIRED_KIOSK_STORAGE_KEY, trimmed);
    } catch {
      // ignore storage errors
    }
    setPairedToken(trimmed);
    onPairedChange?.(trimmed);
    setPairingInput('');
    setLastConfirmation(null);
    clearPersonalInputs(false);
    showToast('Branch tablet paired cleanly.');
  };

  const unpairTablet = () => {
    try {
      window.localStorage.removeItem(PAIRED_KIOSK_STORAGE_KEY);
    } catch {
      // ignore
    }
    setPairedToken('');
    onPairedChange?.('');
    setLastConfirmation(null);
    clearPersonalInputs(false);
    showToast('Branch tablet unpaired.');
  };

  const kioskPunchMutation = useMutation({
    mutationFn: () =>
      api.staffOps.kioskPunch(pairedToken, {
        membershipId:
          kioskMode === 'pin' && selectedKioskMemberId ? selectedKioskMemberId : undefined,
        staffShortCode:
          kioskMode === 'pin' && !selectedKioskMemberId && kioskShortCode.trim()
            ? kioskShortCode.trim().toUpperCase()
            : undefined,
        pin: kioskMode === 'pin' ? kioskPin : undefined,
        qrToken: kioskMode === 'qr' ? kioskQrToken.trim() : undefined,
        punchType: kioskPunchType,
        idempotencyKey: `ui-kiosk-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`
      }),
    onSuccess: (res) => {
      const punchLabel =
        res.entry.punches[res.entry.punches.length - 1]?.punchType.replace(/_/g, ' ') ?? 'punch';
      const msg = `${res.entry.staffName}: ${punchLabel} recorded (${formatBranchIctTime(res.entry.updatedAt)})`;
      showToast(msg);
      setLastConfirmation(msg);
      clearPersonalInputs(false);
      setKioskPunchType('clock_in');
      void terminalRosterQuery.refetch();
      onSuccessComplete?.(res.entry);
    },
    onError: (err) => {
      setKioskPin('');
      setKioskQrToken('');
      showToast(formatOpsError(err), 'error');
      void terminalRosterQuery.refetch();
    }
  });

  const terminalRoster = terminalRosterQuery.data;

  if (!pairedToken) {
    return (
      <div className="space-y-4">
        <div
          className="rounded-2xl border p-4 space-y-3"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
        >
          <div className="flex items-start gap-3">
            <span
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
            >
              <TabletSmartphone className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 space-y-1">
              <div className="text-[0.9375rem] font-semibold">Pair Counter Tablet</div>
              <p className="text-[0.8125rem] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {onOneClickPair
                  ? 'Pair this browser as an active branch attendance kiosk in one click, or paste an existing setup token.'
                  : 'Open Staff Portal -> Staff & Daily Ops to tap 1-Click Pair Tablet or scan a Tablet Pairing QR on this device.'}
              </p>
            </div>
          </div>

          {onOneClickPair ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button type="button" loading={oneClickPending} onClick={onOneClickPair}>
                <TabletSmartphone className="h-4 w-4" aria-hidden="true" />
                <span>1-Click Pair This Device</span>
              </Button>
              <button
                type="button"
                onClick={() => setShowManualTokenInput((prev) => !prev)}
                className="min-h-[40px] rounded-full border px-4 text-[0.8125rem] font-semibold cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              >
                {showManualTokenInput ? 'Hide Manual Token' : 'Use Existing Token'}
              </button>
            </div>
          ) : null}
        </div>

        {!onOneClickPair || showManualTokenInput ? (
          <div className="space-y-3">
            <div>
              <label htmlFor="kiosk-pair-token-input" className="mb-1.5 block text-[0.875rem] font-semibold">
                {t('ops.kiosk.pair_once')}
              </label>
              <input
                id="kiosk-pair-token-input"
                type="password"
                autoComplete="off"
                value={pairingInput}
                onChange={(e) => setPairingInput(e.target.value)}
                placeholder="Paste one-time ksk_... token from Schedules or 1-Click Setup"
                className="min-h-[48px] w-full rounded-2xl border px-4 text-[0.9375rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <div className="flex justify-end gap-2">
              {onCancel ? (
                <Button type="button" variant="secondary" onClick={onCancel}>
                  Cancel
                </Button>
              ) : null}
              <Button type="button" disabled={!pairingInput.trim()} onClick={saveTabletPairing}>
                <TabletSmartphone className="h-4 w-4" aria-hidden="true" />
                <span>{t('ops.kiosk.pair_once')}</span>
              </Button>
            </div>
          </div>
        ) : onCancel ? (
          <div className="flex justify-end">
            <Button type="button" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  function handleKeypadPress(key: (typeof KEYPAD_KEYS)[number]) {
    if (key === 'Clear') {
      setKioskPin('');
      return;
    }
    if (key === 'Back') {
      setKioskPin((prev) => prev.slice(0, -1));
      return;
    }
    setKioskPin((prev) => (prev.length < 8 ? `${prev}${key}` : prev));
  }

  const punchOptions: Array<{
    type: TimePunchType;
    label: string;
    icon: typeof LogIn;
  }> = [
    { type: 'clock_in', label: t('ops.clock_in'), icon: LogIn },
    { type: 'break_start', label: t('ops.start_break'), icon: Coffee },
    { type: 'break_end', label: t('ops.end_break'), icon: Play },
    { type: 'clock_out', label: t('ops.clock_out'), icon: LogOut }
  ];

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        kioskPunchMutation.mutate();
      }}
    >
      {/* Terminal Status Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-[0.8125rem]"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
      >
        <div className="font-semibold">
          {terminalRoster
            ? `${terminalRoster.terminal.branchName} · ${terminalRoster.terminal.name} (${terminalRoster.terminal.terminalCode})`
            : 'Paired Branch Tablet Kiosk'}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              clearPersonalInputs(false);
              setLastConfirmation(null);
            }}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-full border px-3.5 text-[0.75rem] font-semibold cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>{t('ops.kiosk.clear_inputs')}</span>
          </button>
          <button
            type="button"
            onClick={unpairTablet}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-full border px-3 text-[0.75rem] font-semibold cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Unlink className="h-3 w-3" aria-hidden="true" />
            <span>{t('ops.kiosk.unpair')}</span>
          </button>
        </div>
      </div>

      {lastConfirmation ? (
        <div
          role="status"
          className="animate-pop flex items-center gap-3 rounded-2xl border p-4 text-[0.9375rem] font-bold"
          style={{
            borderColor: 'var(--signal-ready)',
            backgroundColor: 'var(--signal-ready-bg)',
            color: 'var(--signal-ready)'
          }}
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{lastConfirmation}</span>
        </div>
      ) : null}

      {terminalRosterQuery.isError ? (
        <div
          className="rounded-2xl border p-4 text-[0.875rem]"
          style={{ borderColor: 'var(--signal-danger)', backgroundColor: 'var(--signal-danger-bg)' }}
        >
          {formatOpsError(terminalRosterQuery.error)} — please unpair and re-pair with an active branch token.
        </div>
      ) : null}

      {/* PIN vs QR Mode Switch */}
      <div
        className="grid grid-cols-2 gap-1.5 rounded-full p-1"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
        role="group"
        aria-label="Kiosk verification method"
      >
        <button
          type="button"
          aria-pressed={kioskMode === 'pin'}
          onClick={() => {
            setKioskMode('pin');
            clearPersonalInputs(true);
          }}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full text-[0.875rem] font-bold transition-all cursor-pointer"
          style={{
            backgroundColor: kioskMode === 'pin' ? 'var(--bg-surface)' : 'transparent',
            color: kioskMode === 'pin' ? 'var(--text-primary)' : 'var(--text-secondary)',
            boxShadow: kioskMode === 'pin' ? 'var(--shadow-card)' : 'none'
          }}
        >
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          <span>Staff PIN</span>
        </button>
        <button
          type="button"
          aria-pressed={kioskMode === 'qr'}
          onClick={() => {
            setKioskMode('qr');
            clearPersonalInputs(false);
          }}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full text-[0.875rem] font-bold transition-all cursor-pointer"
          style={{
            backgroundColor: kioskMode === 'qr' ? 'var(--bg-surface)' : 'transparent',
            color: kioskMode === 'qr' ? 'var(--text-primary)' : 'var(--text-secondary)',
            boxShadow: kioskMode === 'qr' ? 'var(--shadow-card)' : 'none'
          }}
        >
          <QrCode className="h-4 w-4" aria-hidden="true" />
          <span>{t('ops.kiosk.scan_qr')}</span>
        </button>
      </div>

      {/* Punch Action Quick Cards */}
      <div className="space-y-1.5">
        <span className="block text-[0.75rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
          1. Select Punch Action
        </span>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {punchOptions.map((opt) => {
            const activeOpt = kioskPunchType === opt.type;
            const Icon = opt.icon;
            return (
              <button
                key={opt.type}
                type="button"
                onClick={() => setKioskPunchType(opt.type)}
                className="flex min-h-[54px] items-center justify-center gap-2 rounded-2xl border px-3 text-[0.875rem] font-bold transition-all cursor-pointer active:scale-95"
                style={{
                  borderColor: activeOpt ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  backgroundColor: activeOpt ? 'var(--accent-primary)' : 'var(--bg-canvas)',
                  color: activeOpt ? 'var(--on-accent)' : 'var(--text-primary)'
                }}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {kioskMode === 'pin' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Visual Staff Roster Selection */}
          <div className="space-y-3 lg:col-span-6">
            <span className="block text-[0.75rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              2. {t('ops.kiosk.select_staff')}
            </span>
            {terminalRoster?.roster && terminalRoster.roster.length > 0 ? (
              <div className="grid max-h-[280px] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {terminalRoster.roster.map((m) => {
                  const selected = selectedKioskMemberId === m.membershipId;
                  return (
                    <button
                      key={m.membershipId}
                      type="button"
                      disabled={m.isLocked}
                      onClick={() => {
                        setSelectedKioskMemberId(selected ? '' : m.membershipId);
                        setKioskShortCode('');
                        setKioskPin('');
                        setLastConfirmation(null);
                      }}
                      className="flex min-h-[58px] items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition-all cursor-pointer disabled:opacity-45"
                      style={{
                        borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        backgroundColor: selected ? 'var(--accent-tint)' : 'var(--bg-canvas)'
                      }}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[0.9375rem] font-bold">{m.displayName}</div>
                        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {m.staffShortCode ? `ID ${m.staffShortCode}` : m.roleKey}
                          {m.isLocked ? ' · Locked' : ''}
                        </div>
                      </div>
                      {selected ? (
                        <span
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                          style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent)' }}
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : null}

            <div>
              <label htmlFor="kiosk-short-code" className="mb-1 block text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Short Staff ID
              </label>
              <input
                id="kiosk-short-code"
                type="text"
                autoComplete="off"
                value={kioskShortCode}
                disabled={Boolean(selectedKioskMemberId)}
                onChange={(e) => {
                  setKioskShortCode(e.target.value);
                  setKioskPin('');
                }}
                placeholder="e.g. KC-01"
                className="min-h-[44px] w-full rounded-2xl border px-3.5 text-[0.875rem] uppercase disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
          </div>

          {/* Right: Tactile Tablet Numeric PIN Keypad */}
          <div className="space-y-3 lg:col-span-6">
            <span className="block text-[0.75rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              3. {t('ops.kiosk.pin_entry')}
            </span>

            <div
              className="flex min-h-[54px] items-center justify-between rounded-2xl border px-4"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <div className="flex items-center gap-2">
                {Array.from({ length: Math.max(4, kioskPin.length) }).map((_, i) => (
                  <span
                    key={i}
                    className="h-3 w-3 rounded-full transition-colors"
                    style={{
                      backgroundColor:
                        i < kioskPin.length ? 'var(--accent-primary)' : 'var(--border-subtle)'
                    }}
                  />
                ))}
              </div>
              <input
                id="kiosk-pin-input"
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-label="Personal Kiosk PIN"
                maxLength={8}
                value={kioskPin}
                onChange={(e) => setKioskPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="PIN"
                className="w-24 bg-transparent text-right font-mono-ticket text-[1rem] font-bold outline-none"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              {KEYPAD_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleKeypadPress(key)}
                  className="flex min-h-[52px] items-center justify-center rounded-2xl border text-[1.125rem] font-bold transition-transform active:scale-95 cursor-pointer"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor:
                      key === 'Clear' || key === 'Back' ? 'var(--bg-subtle)' : 'var(--bg-canvas)',
                    color: 'var(--text-primary)'
                  }}
                >
                  {key === 'Back' ? <Delete className="h-5 w-5" aria-label="Backspace" /> : key}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="mx-auto flex w-full max-w-[300px] flex-col items-center gap-3">
            <div
              className="relative aspect-square w-full overflow-hidden rounded-3xl border shadow-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              {cameraActive ? (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="h-full w-full object-cover"
                  />
                  {/* Square QR alignment brackets */}
                  <div className="pointer-events-none absolute inset-6">
                    <span className="absolute left-0 top-0 h-6 w-6 rounded-tl-xl border-l-[3px] border-t-[3px]" style={{ borderColor: 'var(--accent-primary)' }} />
                    <span className="absolute right-0 top-0 h-6 w-6 rounded-tr-xl border-r-[3px] border-t-[3px]" style={{ borderColor: 'var(--accent-primary)' }} />
                    <span className="absolute bottom-0 left-0 h-6 w-6 rounded-bl-xl border-b-[3px] border-l-[3px]" style={{ borderColor: 'var(--accent-primary)' }} />
                    <span className="absolute bottom-0 right-0 h-6 w-6 rounded-br-xl border-b-[3px] border-r-[3px]" style={{ borderColor: 'var(--accent-primary)' }} />
                  </div>
                </>
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <span
                    className="inline-flex h-14 w-14 items-center justify-center rounded-2xl border"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface)',
                      color: 'var(--accent-primary)'
                    }}
                  >
                    <QrCode className="h-7 w-7" aria-hidden="true" />
                  </span>
                  <div className="space-y-1">
                    <div className="text-[0.875rem] font-bold">Square Badge Frame</div>
                    <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      Center staff QR badge inside the 1:1 viewfinder
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setCameraActive(true)}
                  >
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    <span>{t('ops.kiosk.scan_qr')}</span>
                  </Button>
                </div>
              )}
            </div>

            {cameraActive ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setCameraActive(false)}
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                <span>Stop Camera</span>
              </Button>
            ) : null}

            {cameraStatus ? (
              <span className="text-center text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                {cameraStatus}
              </span>
            ) : null}
          </div>

          <div>
            <label htmlFor="kiosk-qr-input" className="mb-1 block text-[0.8125rem] font-semibold">
              {t('ops.kiosk.qr_fallback')}
            </label>
            <input
              id="kiosk-qr-input"
              type="password"
              autoComplete="off"
              required
              value={kioskQrToken}
              onChange={(e) => setKioskQrToken(e.target.value)}
              placeholder="Scan or paste QR badge token (kqr_...)"
              className="min-h-[48px] w-full rounded-2xl border px-4 text-[0.9375rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        {onCancel ? (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button
          type="submit"
          size="md"
          className="min-w-[200px] rounded-full py-3 text-[0.9375rem]"
          disabled={
            kioskPunchMutation.isPending ||
            terminalRosterQuery.isError ||
            (kioskMode === 'pin' && kioskPin.length < 4)
          }
          loading={kioskPunchMutation.isPending}
        >
          Submit Kiosk Punch
        </Button>
      </div>
    </form>
  );
}
