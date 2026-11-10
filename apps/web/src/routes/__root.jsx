import React from 'react';
import { Link, Outlet, createRootRoute } from '@tanstack/react-router';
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
  );
}

export const Route = createRootRoute({ component: Root });
