import { PasswordCard } from '@/components/settings/PasswordCard';
import { SessionsCard } from '@/components/settings/SessionsCard';
import { TwoFactorCard } from '@/components/settings/TwoFactorCard';

export function SecuritySettings() {
  return (
    <div className="space-y-6">
      <TwoFactorCard />
      <PasswordCard />
      <SessionsCard />
    </div>
  );
}
