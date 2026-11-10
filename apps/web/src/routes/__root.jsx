import React from 'react';
import { HeadContent, Link, Outlet, Scripts, createRootRoute } from '@tanstack/react-router';
import '../styles.css';

const NAV = [
  { to: '/', label: 'Home' },
  { to: '/scan', label: 'Scan' },
  { to: '/reading', label: 'Reading' },
  { to: '/bank', label: 'Word Bank' },
  { to: '/flashcards', label: 'Flashcards' },
  { to: '/stories', label: 'Stories' },
];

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
            <div className="brand">🇫🇷 French Teacher</div>
            <nav className="nav">
              {NAV.map((n) => (
                <Link key={n.to} to={n.to} className="nav-btn" activeOptions={{ exact: n.to === '/' }}>
                  {n.label}
                </Link>
              ))}
            </nav>
          </header>
          <main className="content">
            <Outlet />
          </main>
        </div>
        <Scripts />
      </body>
    </html>
  );
}

export const Route = createRootRoute({ component: Root });
