import { randomInt } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** 12-char RFC 4648 base32 invite code (60 bits), matching the shared InviteCode schema. */
export function generateInviteCode(length = 12): string {
  let out = '';
  for (let i = 0; i < length; i++) out += BASE32[randomInt(BASE32.length)];
  return out;
}
