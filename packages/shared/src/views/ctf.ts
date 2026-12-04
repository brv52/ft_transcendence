import type { CtfPhase } from '../domain/ctf';

/** GET /ctf (public). */
export interface CtfStatus {
  name: string;
  startsAt: string | null;
  endsAt: string | null;
  freezeAt: string | null;
  registrationOpen: boolean;
  maxTeamSize: number;
  phase: CtfPhase;
  frozen: boolean;
}
