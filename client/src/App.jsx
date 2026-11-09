import React, { useCallback, useState } from 'react';
import Home from './pages/Home.jsx';
import Scan from './pages/Scan.jsx';
import Reading from './pages/Reading.jsx';
import WordBank from './pages/WordBank.jsx';
import Flashcards from './pages/Flashcards.jsx';
import Stories from './pages/Stories.jsx';

const PAGES = [
  { id: 'home', label: 'Home' },
  { id: 'scan', label: 'Scan' },
  { id: 'reading', label: 'Reading' },
  { id: 'bank', label: 'Word Bank' },
  { id: 'flashcards', label: 'Flashcards' },
  { id: 'stories', label: 'Stories' },
];

export default function App() {
  const [page, setPage] = useState('home');
  const [reading, setReading] = useState({ id: null, name: null, text: '' });

  const openReading = useCallback((r) => {
    setReading(r);
    setPage('reading');
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">🇫🇷 French Teacher</div>
        <nav className="nav">
          {PAGES.map((p) => (
            <button
              key={p.id}
              className={page === p.id ? 'nav-btn active' : 'nav-btn'}
              onClick={() => setPage(p.id)}
            >
              {p.label}
            </button>
          ))}
        </nav>
      </header>
      <main className="content">
        {page === 'home' && <Home go={setPage} />}
        {page === 'scan' && <Scan openReading={openReading} />}
        {page === 'reading' && <Reading reading={reading} setReading={setReading} />}
        {page === 'bank' && <WordBank go={setPage} />}
        {page === 'flashcards' && <Flashcards />}
        {page === 'stories' && <Stories openReading={openReading} />}
      </main>
    </div>
  );
}
