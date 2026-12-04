import { AUTH } from '@flaghub/shared';
import { Link } from 'react-router-dom';
import { LEGAL } from './legal';
import { LegalLayout, Section } from './LegalLayout';

export function PrivacyPage() {
  return (
    <LegalLayout title="Privacy Policy">
      <Section title="1. Who is responsible">
        <p>
          This FlagHub instance is operated by {LEGAL.operator} (the “controller”). For any question
          about your data, contact us at{' '}
          <a className="text-primary hover:underline" href={`mailto:${LEGAL.contact}`}>
            {LEGAL.contact}
          </a>
          .
        </p>
      </Section>

      <Section title="2. Data we collect">
        <ul>
          <li>
            Account data: email address, username, password (stored only as an Argon2id hash),
            optional bio, country and avatar.
          </li>
          <li>
            Competition data: team membership, flag submissions (stored as a keyed hash, never in
            clear), solves, hints unlocked, XP and achievements.
          </li>
          <li>
            Two-factor authentication: your TOTP secret, encrypted at rest, and hashed recovery
            codes.
          </li>
          <li>Files you upload (avatars, challenge attachments if you are an author).</li>
          <li>
            Technical data: IP address, user agent and request metadata in security and access logs;
            active sessions (device, IP, last use).
          </li>
        </ul>
      </Section>

      <Section title="3. Why we use it (purposes)">
        <ul>
          <li>To create and run your account and team, and to authenticate you.</li>
          <li>
            To run the competition: scoring, the scoreboard, challenge instances and notifications.
          </li>
          <li>To keep the competition fair: detecting flag sharing and abuse.</li>
          <li>
            To secure the platform: rate limiting, the web application firewall and incident
            investigation.
          </li>
        </ul>
      </Section>

      <Section title="4. Legal basis">
        <p>
          We process your data to perform the service you sign up for (Art. 6(1)(b) GDPR) and, for
          security logs and anti-cheat checks, on the basis of our legitimate interest in a safe and
          fair platform (Art. 6(1)(f) GDPR).
        </p>
      </Section>

      <Section title="5. How long we keep it">
        <ul>
          <li>Security and access logs: 30 days, then deleted.</li>
          <li>Account and competition data: until you delete your account.</li>
          <li>
            When you delete your account, your personal data (email, username, profile, avatar, 2FA
            secrets, sessions, notifications) is erased. Your team’s solves stay on the scoreboard
            under an anonymous placeholder so other teams’ results remain correct.
          </li>
        </ul>
      </Section>

      <Section title="6. Sharing">
        <p>
          We do not sell or share your data. The platform is self-hosted: no analytics, advertising
          or third-party tracking services are used. Your username, team, avatar, level and solves
          are public on the scoreboard and profile pages by design.
        </p>
      </Section>

      <Section title="7. Cookies">
        <p>
          We use a single, strictly necessary cookie (
          <code className="font-mono">{AUTH.refreshCookieName}</code>): an httpOnly, secure cookie
          that keeps you signed in. It is limited to the authentication endpoints and expires after
          7 days. Your theme preference is stored in your browser’s local storage. There are no
          tracking cookies, so no consent banner is needed.
        </p>
      </Section>

      <Section title="8. Your rights">
        <p>You may at any time:</p>
        <ul>
          <li>
            access your data (your profile and settings pages show everything tied to your account);
          </li>
          <li>
            correct it in{' '}
            <Link className="text-primary hover:underline" to="/settings/profile">
              profile settings
            </Link>
            ;
          </li>
          <li>
            delete your account yourself in{' '}
            <Link className="text-primary hover:underline" to="/settings/profile">
              settings
            </Link>
            ;
          </li>
          <li>
            object to processing, or ask for a copy of your data, by contacting {LEGAL.contact};
          </li>
          <li>lodge a complaint with your data protection authority.</li>
        </ul>
      </Section>

      <Section title="9. Security">
        <p>
          All traffic is encrypted with TLS and passes through a web application firewall. Secrets
          are kept in HashiCorp Vault, passwords are hashed, TOTP secrets are encrypted, sessions
          can be revoked, and challenge instances run isolated without internet access.
        </p>
      </Section>

      <Section title="10. Changes">
        <p>
          We will update this page when our practices change and adjust the date above. Significant
          changes will be announced on the platform.
        </p>
      </Section>
    </LegalLayout>
  );
}
