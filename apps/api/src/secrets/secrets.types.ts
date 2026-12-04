export interface AppSecrets {
  dbPassword: string;
  redisPassword: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  jwtMfaSecret: string;
  flagHmacKey: string;
  /** Signs the 60 s terminal tickets the terminal gateway verifies (secret/flaghub/terminal). */
  terminalTicketSecret: string;
  bootstrap: { adminEmail: string; adminUsername: string; adminPassword: string };
}

/** Encrypts small secrets at rest (TOTP seeds). Ciphertext is self-describing via a prefix. */
export interface SecretCipher {
  encrypt(plaintext: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
}

export const APP_SECRETS = Symbol('APP_SECRETS');
export const SECRET_CIPHER = Symbol('SECRET_CIPHER');
export const VAULT_SESSION = Symbol('VAULT_SESSION');
