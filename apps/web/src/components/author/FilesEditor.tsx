import type { AuthorFileView } from '@flaghub/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { FileUpload } from '@/components/upload/FileUpload';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api, errorMessage } from '@/lib/api';
import { downloadFile, formatBytes } from '@/lib/files';
import { qk } from '@/lib/queries';
import { uploadFile } from '@/lib/upload';

export function FilesEditor({
  challengeId,
  files,
  disabled,
}: {
  challengeId: string;
  files: AuthorFileView[];
  disabled?: boolean;
}) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: qk.authorChallenge(challengeId) });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/author/challenges/${challengeId}/files/${id}`),
    onSuccess: refresh,
    onError: (err) => toast.error(errorMessage(err)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Attachments ({files.length})</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {files.length > 0 && (
          <ul className="divide-y divide-border" aria-label="Attachments">
            {files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span>
                <span className="text-xs text-muted-fg">{formatBytes(f.size)}</span>
                <code className="hidden text-xs text-muted-fg md:inline" title="SHA-256">
                  {f.sha256.slice(0, 12)}…
                </code>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() =>
                    downloadFile(f.url, f.name).catch((e: unknown) => toast.error(errorMessage(e)))
                  }
                  aria-label={`Download ${f.name}`}
                >
                  <Download className="h-4 w-4" aria-hidden />
                </Button>
                {!disabled && (
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => remove.mutate(f.id)}
                    aria-label={`Remove ${f.name}`}
                  >
                    <Trash2 className="h-4 w-4 text-danger" aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {!disabled && (
          <FileUpload
            kind="CHALLENGE_ATTACHMENT"
            label="Attach a file"
            upload={(file, onProgress, signal) =>
              uploadFile(`/author/challenges/${challengeId}/files`, file, { onProgress, signal })
            }
            onDone={() => {
              toast.success('File attached');
              void refresh();
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}
