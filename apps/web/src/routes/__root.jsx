import React from 'react';
import { HeadContent, Link, Outlet, Scripts, createRootRoute } from '@tanstack/react-router';
import '../styles.css';
import { dismissNotice, pendingCount, usePending } from '../pending.js';
import { Spinner } from '../ui.jsx';

const NAV = [
  { to: '/scan', label: 'Scan', icon: '📷' },
  { to: '/reading', label: 'Read', icon: '🎧' },
  { to: '/bank', label: 'Word bank', icon: '📚' },
  { to: '/flashcards', label: 'Flashcards', icon: '🃏' },
  { to: '/stories', label: 'Stories', icon: '✍️' },
];

/** Header pill: shows word-bank adds in progress on every page. */
function PendingPill() {
  const s = usePending();
  const n = pendingCount(s);
  if (!n) return null;
  return (
    <Link to="/bank" className="pending-pill" title="Adding words can take up to a minute or two. You can keep using the app.">
      <Spinner /> Adding {n} word{n === 1 ? '' : 's'}…
    </Link>
  );
}

/** Result of the last word-bank add: success fades out, errors stay until dismissed. */
function Notice() {
  const { notice } = usePending();
  React.useEffect(() => {
    if (notice?.kind !== 'ok') return undefined;
    const t = setTimeout(dismissNotice, 4000);
    return () => clearTimeout(t);
  }, [notice]);
  if (!notice) return null;
  return (
    <div className={`toast ${notice.kind === 'error' ? 'toast-error' : ''}`} role="status">
      {notice.text}
      {notice.kind === 'error' && <button className="toast-close" onClick={dismissNotice} aria-label="Dismiss">✕</button>}
    </div>
  );
}

function Root() {
  return (
    <html lang="en">
      <head>
        <meta charSet="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>French Teacher</title>
        <HeadContent />
      </head>
      <body>
        <div className="app">
          <header className="topbar">
            <div className="topbar-inner">
              <Link to="/" className="brand" aria-label="French Teacher home">
                <span className="brand-mark" aria-hidden><span /><span /><span /></span>
                <span className="brand-text">French Teacher</span>
              </Link>
              <nav className="nav">
                {NAV.map((n) => (
                  <Link key={n.to} to={n.to} className="nav-link" activeProps={{ className: 'active' }}>
                    <span className="nav-icon" aria-hidden>{n.icon}</span>
                    {n.label}
                  </Link>
                ))}
              </nav>
              <span className="spacer" />
              <PendingPill />
            </div>
          </header>
          <main className="content">
            <Outlet />
          </main>
          <Notice />
        </div>
        <Scripts />
      </body>
    </html>
  );
}

function NotFound() {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden>🧭</div>
      <h3>Page not found</h3>
      <p>That page doesn't exist.</p>
      <div className="empty-actions"><Link to="/" className="btn btn-primary">Go home</Link></div>
    </div>
  );
}

export const Route = createRootRoute({ component: Root, notFoundComponent: NotFound });
