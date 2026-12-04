import { Link } from 'react-router-dom';
import { LEGAL } from './legal';
import { LegalLayout, Section } from './LegalLayout';

export function TermsPage() {
  return (
    <LegalLayout title="Terms of Service">
      <Section title="1. Acceptance">
        <p>
          By creating an account you agree to these terms and to the{' '}
          <Link className="text-primary hover:underline" to="/privacy">
            Privacy Policy
          </Link>
          . The platform is operated by {LEGAL.operator}.
        </p>
      </Section>

      <Section title="2. Eligibility">
        <p>
          You must be old enough to consent to the processing of your data in your country (at least
          16 in most EU countries) and you may hold only one account.
        </p>
      </Section>

      <Section title="3. Your account">
        <p>
          You are responsible for keeping your credentials secret and for everything done with your
          account. Use a strong password, enable two-factor authentication, and tell us immediately
          at {LEGAL.contact} if you suspect your account has been compromised.
        </p>
      </Section>

      <Section title="4. Fair play">
        <ul>
          <li>
            Attack only the challenge instances you start from the platform. The platform itself
            (website, API, WAF, servers) is out of scope.
          </li>
          <li>
            Do not share flags, hints or full solutions with other teams during the competition.
          </li>
          <li>
            No denial-of-service, brute forcing of the flag form, or attempts to degrade the service
            for others.
          </li>
          <li>
            One account per person and one team per account. Do not create accounts to gain an
            advantage.
          </li>
          <li>Do not try to escape a challenge container or reach other teams’ instances.</li>
        </ul>
        <p>
          Found a real vulnerability in the platform? Report it privately to {LEGAL.contact};
          good-faith reports are welcome and will not be sanctioned.
        </p>
      </Section>

      <Section title="5. Consequences">
        <p>
          Breaking these rules may lead, depending on severity, to a warning, removal of points or
          solves, disqualification of the team, or a permanent ban. Flag-sharing alerts are reviewed
          by administrators before any action.
        </p>
      </Section>

      <Section title="6. Content you provide">
        <p>
          You keep the rights to content you upload (avatar, bio, and challenges if you are an
          author). You grant the operator a non-exclusive, royalty-free licence to host, display and
          run it on the platform for the duration of the competition and its archive. Do not upload
          content you have no rights to, or anything unlawful or malicious beyond the intended scope
          of a challenge.
        </p>
      </Section>

      <Section title="7. Intentionally vulnerable software">
        <p>
          Challenges are deliberately insecure. Use the techniques you learn only on systems you are
          authorised to test. Downloadable challenge files may contain exploits or malware samples;
          handle them in an isolated environment.
        </p>
      </Section>

      <Section title="8. Disclaimer and liability">
        <p>
          The platform is provided “as is”, without warranty of availability or fitness for a
          purpose. To the extent permitted by law, the operator is not liable for indirect damages,
          lost data or lost results caused by outages, bugs or the actions of other users.
        </p>
      </Section>

      <Section title="9. Termination">
        <p>
          You may delete your account at any time in your settings. We may suspend or terminate
          accounts that break these terms.
        </p>
      </Section>

      <Section title="10. Changes and contact">
        <p>
          We may update these terms; the date above shows the latest version, and continued use
          after a change means you accept it. Questions:{' '}
          <a className="text-primary hover:underline" href={`mailto:${LEGAL.contact}`}>
            {LEGAL.contact}
          </a>
          .
        </p>
      </Section>
    </LegalLayout>
  );
}
