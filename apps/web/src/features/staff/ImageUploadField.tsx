import { ImagePlus, Loader2, Trash2, Upload } from 'lucide-react';
import { useId, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { processDrinkImageFile, type ImageUploadAspectMode } from '../../lib/imageUpload.js';

export function ImageUploadField({
  value,
  drinkName = '',
  label = 'Drink Photo',
  aspectMode = 'square',
  onChange
}: {
  value: string;
  drinkName?: string;
  label?: string;
  aspectMode?: ImageUploadAspectMode;
  onChange: (nextImagePath: string) => void;
}) {
  const autoId = useId();
  const inputId = label === 'Drink Photo' ? 'drink-photo-file' : `photo-file-${autoId}`;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadMeta, setUploadMeta] = useState<string | null>(null);

  const hasPhoto = Boolean(value.trim());

  async function handleFile(file: File | undefined | null) {
    if (!file) return;
    setProcessing(true);
    setUploadError(null);
    try {
      const processed = await processDrinkImageFile(file, { aspectMode });
      onChange(processed.dataUrl);
      const kb = Math.max(1, Math.round(processed.sizeBytes / 1024));
      setUploadMeta(`${file.name} · ${kb} KB`);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to process image file.');
    } finally {
      setProcessing(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    void handleFile(file);
  }

  function handlePaste(e: ClipboardEvent<HTMLDivElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void handleFile(file);
          return;
        }
      }
    }
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-[0.875rem] font-semibold">
          {label}
        </label>
        {uploadMeta ? (
          <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            {uploadMeta}
          </span>
        ) : null}
      </div>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
        aria-label={`Upload ${label.toLowerCase()}`}
        className="sr-only"
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onPaste={handlePaste}
        className={`flex max-w-full flex-col gap-4 overflow-hidden rounded-2xl border p-4 transition-all duration-200 ease-out sm:flex-row sm:items-center ${
          dragging ? 'scale-[1.01] shadow-md' : ''
        }`}
        style={{
          backgroundColor: dragging ? 'var(--accent-tint)' : 'var(--bg-canvas)',
          borderColor: dragging ? 'var(--accent-primary)' : 'var(--border-subtle)',
          borderStyle: hasPhoto ? 'solid' : 'dashed'
        }}
      >
        <div key={hasPhoto ? 'has-photo' : 'no-photo'} className="animate-pop shrink-0">
          <DrinkImage
            src={hasPhoto ? value : null}
            alt={drinkName.trim() || `${label} preview`}
            className={aspectMode === 'banner' ? 'aspect-[16/7] w-40 sm:w-48 rounded-2xl' : 'h-24 w-24 rounded-2xl'}
          />
        </div>

        <div className="min-w-0 max-w-full flex-1 space-y-3">
          <div className="space-y-1">
            <div className="text-[0.875rem] font-semibold">
              {processing
                ? 'Optimizing photo…'
                : hasPhoto
                  ? `${label} ready`
                  : 'Drop an image file here, paste, or browse'}
            </div>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              {aspectMode === 'banner'
                ? 'Supports JPEG, PNG, WebP, or GIF up to 10 MB. Keeps wide 16:7 banner framing.'
                : 'Supports JPEG, PNG, WebP, or GIF up to 10 MB. Automatically framed square.'}
            </p>
          </div>

          <div className="flex max-w-full flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={processing}
              className="max-w-full whitespace-normal text-center"
              onClick={() => inputRef.current?.click()}
            >
              {processing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : hasPhoto ? (
                <Upload className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ImagePlus className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{hasPhoto ? 'Replace Photo' : 'Choose Image File'}</span>
            </Button>

            {hasPhoto ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  onChange('');
                  setUploadMeta(null);
                  setUploadError(null);
                }}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Remove Photo</span>
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {uploadError ? (
        <p role="alert" className="text-[0.8125rem] font-medium" style={{ color: 'var(--signal-danger)' }}>
          {uploadError}
        </p>
      ) : null}
    </div>
  );
}
