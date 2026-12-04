import type { ChallengeFileView } from '@flaghub/shared';
import { useQuery } from '@tanstack/react-query';
import { Download, Eye, EyeOff, FileText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { api, errorMessage } from '@/lib/api';
import { downloadFile, formatBytes, isPreviewable } from '@/lib/files';

function Preview({ file }: { file: ChallengeFileView }) {
  const image = file.mime.startsWith('image/');
  const q = useQuery({
    queryKey: ['file-preview', file.id],
    queryFn: async () => {
      const blob = await api.blob(file.url);
      return image ? { url: URL.createObjectURL(blob) } : { text: await blob.text() };
    },
    staleTime: Infinity,
    gcTime: 0,
  });
  const url = q.data && 'url' in q.data ? q.data.url : null;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  if (q.isPending) return <Spinner label="Loading preview" />;
  if (q.isError) return <p className="text-sm text-danger">{errorMessage(q.error)}</p>;
  if (url)
    return <img src={url} alt={file.name} className="max-h-80 rounded border border-border" />;
  return (
    <pre className="max-h-80 overflow-auto rounded-md bg-muted p-3 font-mono text-xs">
      {q.data && 'text' in q.data ? q.data.text : ''}
    </pre>
  );
}

function FileRow({ file }: { file: ChallengeFileView }) {
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      await downloadFile(file.url, file.name);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="rounded-md border border-border p-2">
      <div className="flex items-center gap-2">
        <FileText className="h-4 w-4 shrink-0 text-muted-fg" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-sm">{file.name}</span>
        <span className="text-xs text-muted-fg">{formatBytes(file.size)}</span>
        {isPreviewable(file.mime) && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setPreview((v) => !v)}
            aria-label={`${preview ? 'Hide preview of' : 'Preview'} ${file.name}`}
            aria-expanded={preview}
          >
            {preview ? (
              <EyeOff className="h-4 w-4" aria-hidden />
            ) : (
              <Eye className="h-4 w-4" aria-hidden />
            )}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => void download()}
          disabled={busy}
          aria-label={`Download ${file.name}`}
        >
          <Download className="h-4 w-4" aria-hidden />
        </Button>
      </div>
      {preview && (
        <div className="mt-2">
          <Preview file={file} />
        </div>
      )}
    </li>
  );
}

export function FileList({ files }: { files: ChallengeFileView[] }) {
  if (files.length === 0) return null;
  return (
    <section aria-labelledby="files-heading" className="space-y-2">
      <h3 id="files-heading" className="text-sm font-semibold">
        Files
      </h3>
      <ul className="space-y-2">
        {files.map((f) => (
          <FileRow key={f.id} file={f} />
        ))}
      </ul>
    </section>
  );
}
