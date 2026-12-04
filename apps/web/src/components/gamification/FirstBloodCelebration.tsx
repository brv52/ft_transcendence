import { toast } from 'sonner';
import { useAuth } from '@/lib/auth';
import { confetti } from '@/lib/confetti';
import { useSocketEvent } from '@/lib/socket';

/** Confetti and a toast when your own team draws first blood (the event reaches everyone). */
export function FirstBloodCelebration() {
  const { me } = useAuth();
  useSocketEvent('solve:new', (p) => {
    if (!p.firstBlood || !me?.team || p.teamName !== me.team.name) return;
    confetti();
    toast.success(`First blood on ${p.challengeTitle}!`, { description: `by ${p.username}` });
  });
  return null;
}
