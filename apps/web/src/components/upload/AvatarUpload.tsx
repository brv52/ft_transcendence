import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { uploadFile } from '@/lib/upload';
import { FileUpload } from './FileUpload';

/** Avatar editor for the current user (`users/me`) or a team (`teams/:id`). */
export function AvatarUpload({
  name,
  url,
  base,
  kind,
  onChange,
}: {
  name: string;
  url: string | null;
  /** `/users/me` or `/teams/<id>`; the avatar lives at `${base}/avatar`. */
  base: string;
  kind: 'USER_AVATAR' | 'TEAM_AVATAR';
  onChange: () => void | Promise<void>;
}) {
  const [removing, setRemoving] = useState(false);
  const remove = async () => {
    setRemoving(true);
    try {
      await api.delete(`${base}/avatar`);
      toast.success('Avatar removed');
      await onChange();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRemoving(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Avatar name={name} url={url} size="xl" />
      <div className="min-w-[14rem] flex-1">
        <FileUpload
          kind={kind}
          label="Choose an image"
          preview
          upload={(file, onProgress, signal) =>
            uploadFile(`${base}/avatar`, file, { method: 'PUT', onProgress, signal })
          }
          onDone={async () => {
            toast.success('Avatar updated');
            await onChange();
          }}
        />
      </div>
      {url && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void remove()}
          disabled={removing}
        >
          <Trash2 className="h-4 w-4" aria-hidden /> Remove
        </Button>
      )}
    </div>
  );
}
