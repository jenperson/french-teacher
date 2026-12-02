import React, { useEffect, useState } from 'react';
import { Link, createFileRoute } from '@tanstack/react-router';
import { api } from '../api.js';

const MODES = [
  { to: '/scan', icon: '📷', title: 'Scan a page', desc: 'Snap a photo of French text — a book, a menu, a sign — and turn it into something you can read along with.' },
  { to: '/reading', icon: '🎧', title: 'Read & listen', desc: 'Hear the text in a native French voice, tap any word to hear it alone, then read it aloud to check your pronunciation.' },
  { to: '/bank', icon: '📚', title: 'Word bank', desc: 'Every word you save, sorted by category, with verb conjugations and your mastery progress.' },
  { to: '/flashcards', icon: '🃏', title: 'Flashcards', desc: 'Drill your words in both directions. A word is mastered after 20 correct answers each way.' },
  { to: '/stories', icon: '✍️', title: 'Stories', desc: 'Get a short French story written around the words you are learning, ready to read aloud.' },
];

export default function Index() {
  const [stats, setStats] = useState(null);

  useEffect(() => {
    Promise.all([api('/api/words'), api('/api/readings')])
      .then(([w, r]) => setStats({
        words: w.words.length,
        mastered: w.words.filter((x) => x.completed).length,
        readings: r.readings.length,
      }))
      .catch(() => {});
  }, []);

  const isNew = !stats || (stats.words === 0 && stats.readings === 0);

  return (
    <div>
      <section className="hero">
        <h1>Learn French by reading and listening</h1>
        <p>
          Bring in any French text, listen to it, practice saying it, and keep the words you want to learn.
        </p>
        <div className="row wrap">
          {isNew ? (
            <>
              <Link to="/scan" className="btn btn-primary btn-lg">📷 Scan a page</Link>
              <Link to="/reading" className="btn btn-secondary btn-lg">Paste some text</Link>
            </>
          ) : (
            <>
              <Link to="/reading" className="btn btn-primary btn-lg">Continue reading</Link>
              {stats.words > 0 && <Link to="/flashcards" className="btn btn-secondary btn-lg">Practice flashcards</Link>}
            </>
          )}
        </div>
      </section>

      {stats && !isNew && (
        <div className="stats">
          <div className="stat"><div className="stat-value">{stats.words}</div><div className="stat-label">words saved</div></div>
          <div className="stat"><div className="stat-value">{stats.mastered}</div><div className="stat-label">words mastered</div></div>
          <div className="stat"><div className="stat-value">{stats.readings}</div><div className="stat-label">saved readings</div></div>
        </div>
      )}

      <div className="mode-grid">
        {MODES.map((m) => (
          <Link key={m.to} to={m.to} className="mode-card">
            <span className="mode-icon" aria-hidden>{m.icon}</span>
            <span>
              <div className="mode-title">{m.title}</div>
              <div className="mode-desc">{m.desc}</div>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

export const Route = createFileRoute('/')({ component: Index });
