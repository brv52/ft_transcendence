import { Link } from 'react-router-dom';

export function Footer() {
  return (
    <footer className="border-t border-border">
      <div className="container flex flex-col items-center justify-between gap-2 py-6 text-sm text-muted-fg sm:flex-row">
        <p className="font-mono">FlagHub — capture the flag, fairly.</p>
        <nav aria-label="Legal" className="flex gap-4">
          <Link to="/privacy" className="hover:text-primary">
            Privacy
          </Link>
          <Link to="/terms" className="hover:text-primary">
            Terms
          </Link>
          <a
            href="https://github.com/"
            target="_blank"
            rel="noreferrer noopener"
            className="hover:text-primary"
          >
            GitHub
          </a>
        </nav>
      </div>
    </footer>
  );
}
