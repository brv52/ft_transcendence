import { Download } from 'lucide-react';
import { useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { saveText } from '@/lib/files';

/** One-time display of recovery codes; the user must confirm they saved them. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const text = codes.join('\n');
  return (
    <div className="space-y-4">
      <p className="text-sm">
        Store these recovery codes somewhere safe. Each one signs you in once if you lose your
        authenticator. <strong>They will not be shown again.</strong>
      </p>
      <ul
        className="grid grid-cols-2 gap-2 rounded-md bg-muted p-3 font-mono text-sm"
        aria-label="Recovery codes"
      >
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={text} label="Copy recovery codes" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => saveText('flaghub-recovery-codes.txt', `${text}\n`)}
        >
          <Download className="h-4 w-4" aria-hidden /> Download
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id="codes-saved" checked={saved} onCheckedChange={(v) => setSaved(v === true)} />
        <Label htmlFor="codes-saved">I have saved my recovery codes</Label>
      </div>
      <Button type="button" onClick={onDone} disabled={!saved}>
        Done
      </Button>
    </div>
  );
}
