import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Camera,
  CheckCircle2,
  KeyRound,
  QrCode,
  RefreshCw,
  TabletSmartphone,
  Unlink
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { StaffTimeEntryDto, TimePunchType } from '@coffee/shared';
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

export function BranchKioskPunchPanel({
  active,
  onSuccessComplete,
  onCancel
}: {
  active: boolean;
  onSuccessComplete?: (entry: StaffTimeEntryDto) => void;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const { showToast } = useToast();

  const [pairedToken, setPairedToken] = useState<string>(() => readPairedKioskToken());
  const [pairingInput, setPairingInput] = useState('');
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
    }
  }, [active]);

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
          'Live camera QR detection unsupported on this browser — use scanner/manual QR input below.'
        );
        setCameraActive(false);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' }
        });
        if (cancelled) {
          for (const tr of stream.getTracks()) tr.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector: new (opts?: { formats?: string[] }) => {
              detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
            };
          }
        ).BarcodeDetector;
        const detector = new DetectorCtor({ formats: ['qr_code'] });

        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const raw = codes[0]?.rawValue?.trim();
            if (raw) {
              setKioskQrToken(raw);
              setCameraStatus('QR badge scanned cleanly.');
              stopCamera();
              return;
            }
          } catch {
            // keep polling
          }
          rafId = requestAnimationFrame(() => void tick());
        };
        rafId = requestAnimationFrame(() => void tick());
      } catch {
        setCameraStatus('Camera unavailable — enter or scan QR badge token in the fallback field below.');
        setCameraActive(false);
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
      // ignore storage quota errors
    }
    setPairedToken(trimmed);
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
      const msg = `${res.entry.staffName}: ${punchLabel} recorded (${formatBranchIctTime(res.entry.updatedAt)}).`;
      showToast(msg);
      setLastConfirmation(msg);
      // Immediately scrub all personal inputs between staff members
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
        <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
          A branch manager provisions and pairs this tablet once from Staff Portal Schedules setup.
          Staff cannot self-issue terminal credentials from this screen.
        </p>
        <div>
          <label htmlFor="kiosk-pair-token-input" className="mb-1 block text-[0.8125rem] font-semibold">
            {t('ops.kiosk.pair_once')}
          </label>
          <input
            id="kiosk-pair-token-input"
            type="password"
            autoComplete="off"
            value={pairingInput}
            onChange={(e) => setPairingInput(e.target.value)}
            placeholder="Paste one-time ksk_... token from Schedules setup"
            className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
          />
        </div>
        <div className="flex justify-end gap-2">
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Cancel
            </button>
          ) : null}
          <button
            type="button"
            disabled={!pairingInput.trim()}
            onClick={saveTabletPairing}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
          >
            <TabletSmartphone className="h-4 w-4" aria-hidden="true" />
            <span>{t('ops.kiosk.pair_once')}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        kioskPunchMutation.mutate();
      }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-[0.8125rem]"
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
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>{t('ops.kiosk.clear_inputs')}</span>
          </button>
          <button
            type="button"
            onClick={unpairTablet}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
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
          className="flex items-center gap-2 rounded-xl border p-3 text-[0.8125rem] font-semibold"
          style={{ borderColor: 'var(--signal-ready)', backgroundColor: 'var(--signal-ready-bg)' }}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{lastConfirmation}</span>
        </div>
      ) : null}

      {terminalRosterQuery.isError ? (
        <div
          className="rounded-xl border p-3 text-[0.8125rem]"
          style={{ borderColor: 'var(--signal-danger)', backgroundColor: 'var(--signal-danger-bg)' }}
        >
          {formatOpsError(terminalRosterQuery.error)} — please unpair and re-pair with an active branch token.
        </div>
      ) : null}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setKioskMode('pin');
            clearPersonalInputs(true);
          }}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border text-[0.875rem] font-semibold cursor-pointer"
          style={{
            borderColor: kioskMode === 'pin' ? 'var(--accent-primary)' : 'var(--border-subtle)',
            backgroundColor: kioskMode === 'pin' ? 'var(--accent-tint)' : 'var(--bg-subtle)'
          }}
        >
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          <span>PIN</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setKioskMode('qr');
            clearPersonalInputs(false);
          }}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border text-[0.875rem] font-semibold cursor-pointer"
          style={{
            borderColor: kioskMode === 'qr' ? 'var(--accent-primary)' : 'var(--border-subtle)',
            backgroundColor: kioskMode === 'qr' ? 'var(--accent-tint)' : 'var(--bg-subtle)'
          }}
        >
          <QrCode className="h-4 w-4" aria-hidden="true" />
          <span>{t('ops.kiosk.scan_qr')}</span>
        </button>
      </div>

      {kioskMode === 'pin' ? (
        <div className="space-y-3">
          {terminalRoster?.roster && terminalRoster.roster.length > 0 ? (
            <div>
              <div className="mb-1 text-[0.75rem] font-semibold">
                {t('ops.kiosk.select_staff')}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {terminalRoster.roster.map((m) => {
                  const selected = selectedKioskMemberId === m.membershipId;
                  return (
                    <button
                      key={m.membershipId}
                      type="button"
                      onClick={() => {
                        setSelectedKioskMemberId(selected ? '' : m.membershipId);
                        setKioskShortCode('');
                        setKioskPin('');
                        setLastConfirmation(null);
                      }}
                      className="min-h-[44px] rounded-xl border px-3 py-2 text-left text-[0.8125rem] font-semibold cursor-pointer"
                      style={{
                        borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        backgroundColor: selected ? 'var(--accent-tint)' : 'var(--bg-subtle)'
                      }}
                    >
                      <div>{m.displayName}</div>
                      <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        {m.staffShortCode ? `ID: ${m.staffShortCode}` : m.roleKey}
                        {m.isLocked ? ' · Locked' : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="kiosk-short-code" className="mb-1 block text-[0.8125rem] font-semibold">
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
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] uppercase disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <div>
              <label htmlFor="kiosk-pin-input" className="mb-1 block text-[0.8125rem] font-semibold">
                {t('ops.kiosk.pin_entry')}
              </label>
              <input
                id="kiosk-pin-input"
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-label="Personal Kiosk PIN"
                required
                maxLength={8}
                value={kioskPin}
                onChange={(e) => setKioskPin(e.target.value)}
                placeholder="4–8 digits"
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCameraActive((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <Camera className="h-4 w-4" aria-hidden="true" />
              <span>{cameraActive ? 'Stop Camera' : t('ops.kiosk.scan_qr')}</span>
            </button>
            {cameraStatus ? (
              <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                {cameraStatus}
              </span>
            ) : null}
          </div>
          {cameraActive ? (
            <video
              ref={videoRef}
              playsInline
              muted
              className="h-40 w-full rounded-xl border object-cover"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          ) : null}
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
              placeholder="Scan or paste QR token (kqr_...)"
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
        </div>
      )}

      <div>
        <label htmlFor="kiosk-punch-action" className="mb-1 block text-[0.8125rem] font-semibold">
          Punch Action
        </label>
        <select
          id="kiosk-punch-action"
          value={kioskPunchType}
          onChange={(e) => setKioskPunchType(e.target.value as TimePunchType)}
          className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          <option value="clock_in">{t('ops.clock_in')}</option>
          <option value="break_start">{t('ops.start_break')}</option>
          <option value="break_end">{t('ops.end_break')}</option>
          <option value="clock_out">{t('ops.clock_out')}</option>
        </select>
      </div>

      <div className="flex justify-end gap-2">
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Cancel
          </button>
        ) : null}
        <button
          type="submit"
          disabled={kioskPunchMutation.isPending || terminalRosterQuery.isError}
          className="min-h-[44px] rounded-xl px-5 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
          style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
        >
          Submit Kiosk Punch
        </button>
      </div>
    </form>
  );
}
