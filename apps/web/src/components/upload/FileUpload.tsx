import type { FileKind } from '@flaghub/shared';
import { Upload, X } from 'lucide-react';
import { type DragEvent, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api';
import { formatBytes } from '@/lib/files';
import { acceptAttr, acceptLabel, preflightMessage } from '@/lib/upload-rules';
import { FILE_RULES } from '@flaghub/shared';
import { cn } from '@/lib/utils';

export interface FileUploadProps {
  kind: FileKind;
  label: string;
  /** Performs the upload; call `onProgress` with 0..1. */
  upload: (file: File, onProgress: (f: number) => void, signal: AbortSignal) => Promise<unknown>;
  onDone?: () => void;
  /** Show a local image preview while uploading (avatars). */
  preview?: boolean;
  disabled?: boolean;
}

/**
 * Upload control (§15 / P7.9): click or drop, client pre-flight with the shared rules, progress bar,
 * cancel, image preview and inline errors. The server re-validates everything.
 */
export function FileUpload({ kind, label, upload, onDone, preview, disabled }: FileUploadProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (!preview || !file || !file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setPreviewUrl(null);
    };
  }, [file, preview]);

  const start = async (f: File) => {
    setError(null);
    const bad = preflightMessage(kind, f);
    if (bad) return setError(bad);
    const ctrl = new AbortController();
    abort.current = ctrl;
    setFile(f);
    setProgress(0);
    try {
      await upload(f, setProgress, ctrl.signal);
      onDone?.();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) setError(errorMessage(err));
    } finally {
      abort.current = null;
      setProgress(null);
      setFile(null);
      if (input.current) input.current.value = '';
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files[0];
    if (f && !disabled && progress === null) void start(f);
  };
  const busy = progress !== null;

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        data-testid="dropzone"
        className={cn(
          'flex flex-col items-center gap-2 rounded-lg border border-dashed border-border p-4 text-center text-sm',
          over && 'border-primary bg-primary/5',
        )}
      >
        {busy && file ? (
          <div className="flex w-full items-center gap-3">
            {previewUrl && (
              <img src={previewUrl} alt="Preview" className="h-12 w-12 rounded-full object-cover" />
            )}
            <div className="min-w-0 flex-1 space-y-1 text-left">
              <p className="truncate">
                {file.name} <span className="text-muted-fg">({formatBytes(file.size)})</span>
              </p>
              <div
                role="progressbar"
                aria-label={`Uploading ${file.name}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress * 100)}
                className="h-1.5 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full bg-primary transition-[width]"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={() => abort.current?.abort()}
              aria-label="Cancel upload"
            >
              <X className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        ) : (
          <>
            <Upload className="h-5 w-5 text-muted-fg" aria-hidden />
            <label
              htmlFor={id}
              className={cn(
                'cursor-pointer font-medium text-primary hover:underline',
                disabled && 'pointer-events-none opacity-50',
              )}
            >
              {label}
            </label>
            <span className="text-xs text-muted-fg">
              or drop it here · {acceptLabel(kind)} · max {formatBytes(FILE_RULES[kind].maxBytes)}
            </span>
          </>
        )}
        <input
          ref={input}
          id={id}
          type="file"
          className="sr-only"
          accept={acceptAttr(kind)}
          disabled={disabled || busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void start(f);
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
