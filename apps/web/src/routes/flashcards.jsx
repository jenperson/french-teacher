import { Link, createFileRoute } from '@tanstack/react-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Alert, Chip, Empty, PageHeader, ProgressBar, Segmented } from '../ui.jsx';

const MIN = 5;
const MAX = 50;
const MODES = [
  { value: 'random', label: 'Random mix' },
  { value: 'category', label: 'One category' },
  { value: 'select', label: 'Pick words' },
];

export default function Flashcards() {
  const [words, setWords] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState('random');
  const [count, setCount] = useState(20);
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [cards, setCards] = useState(null);
  const [error, setError] = useState(null);

  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [results, setResults] = useState([]);

  useEffect(() => {
    api('/api/words')
      .then((r) => setWords(r.words))
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true));
  }, []);

  const categories = useMemo(() => {
    const m = new Map();
    for (const w of words) m.set(w.category, (m.get(w.category) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [words]);

  function toggleSelected(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Why the Start button is disabled, if it is.
  const blocker =
    mode === 'random' && words.length < MIN ? `You need at least ${MIN} words in your bank for a random session.`
    : mode === 'category' && !category ? 'Choose a category.'
    : mode === 'select' && selected.size < MIN ? `Pick at least ${MIN} words (${selected.size} picked).`
    : null;

  async function build() {
    setError(null);
    try {
      const body = { mode, count: mode === 'select' ? Math.min(MAX, Math.max(MIN, selected.size)) : count };
      if (mode === 'category') body.category = category;
      if (mode === 'select') body.wordIds = [...selected];
      const r = await api('/api/flashcards', { method: 'POST', body });
      setCards(r.cards.map((c) => ({ ...c, direction: c.direction ?? (Math.random() < 0.5 ? 'en-to-fr' : 'fr-to-en') })));
      setIndex(0);
      setRevealed(false);
      setResults([]);
    } catch (err) {
      setError(err.message);
    }
  }

  const answer = useCallback((correct) => {
    const card = cards[index];
    setResults((prev) => [...prev, { card, correct }]);
    api(`/api/words/${card.id}/progress`, { method: 'POST', body: { direction: card.direction, correct } })
      .catch((e) => setError(e.message));
    setIndex(index + 1);
    setRevealed(false);
  }, [cards, index]);

  const inSession = cards && index < cards.length;

  // Keyboard: Space/Enter reveals, → or K = correct, ← or J = incorrect.
  useEffect(() => {
    if (!inSession) return undefined;
    function onKey(e) {
      if (e.target.closest('input, textarea, select')) return;
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setRevealed(true); }
      else if (revealed && (e.key === 'ArrowRight' || e.key === 'k')) answer(true);
      else if (revealed && (e.key === 'ArrowLeft' || e.key === 'j')) answer(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inSession, revealed, answer]);

  // ---------- Setup ----------
  if (!cards) {
    return (
      <div>
        <PageHeader title="Flashcards" subtitle="Each card shows a word in English or French — say or think the translation, then flip to check." />
        <Alert message={error} onDismiss={() => setError(null)} />

        {loaded && words.length === 0 && !error ? (
          <div className="card">
            <Empty icon="🃏" title="No words to practice yet" actions={<Link to="/bank" className="btn btn-primary">Add words</Link>}>
              Flashcards use the words in your word bank. Add at least {MIN} to get started.
            </Empty>
          </div>
        ) : (
          <div className="card setup">
            <div className="field">
              <span className="field-label">Which words?</span>
              <Segmented label="Which words" options={MODES} value={mode} onChange={setMode} />
            </div>

            {mode === 'category' && (
              <div className="field">
                <span className="field-label">Category</span>
                <div className="chips">
                  {categories.map(([c, n]) => (
                    <Chip key={c} selected={category === c} onClick={() => setCategory(c)}>
                      <span className="category">{c}</span> <span className="chip-sub">{n}</span>
                    </Chip>
                  ))}
                </div>
              </div>
            )}

            {mode === 'select' && (
              <div className="field">
                <span className="field-label">Words <span className="count">({selected.size} picked)</span></span>
                <div className="chips pick-list">
                  {words.map((w) => (
                    <Chip key={w.id} selected={selected.has(w.id)} onClick={() => toggleSelected(w.id)}>
                      {w.french} <span className="chip-sub">{w.english}</span>
                    </Chip>
                  ))}
                </div>
              </div>
            )}

            {mode !== 'select' && (
              <div className="field">
                <span className="field-label">How many cards?</span>
                <div className="range-row">
                  <input type="range" min={MIN} max={MAX} step={1} value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="Number of cards" />
                  <span className="range-value">{count}</span>
                </div>
                {mode === 'random' && words.length < count && words.length >= MIN && (
                  <span className="field-hint">You have {words.length} words, so the session will have {words.length} cards.</span>
                )}
              </div>
            )}

            <div className="row wrap" style={{ marginTop: 26 }}>
              <button className="btn btn-primary btn-lg" onClick={build} disabled={!!blocker}>Start practicing</button>
              {blocker && <span className="muted small">{blocker}</span>}
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------- Results ----------
  if (index >= cards.length) {
    const correct = results.filter((r) => r.correct).length;
    const missed = results.filter((r) => !r.correct);
    return (
      <div className="session">
        <div className="card" style={{ textAlign: 'center', padding: 32 }}>
          <div style={{ fontSize: '2.4rem' }} aria-hidden>{correct === results.length ? '🎉' : '👏'}</div>
          <h1 style={{ marginTop: 8 }}>Session complete</h1>
          <div className="result-score">{correct}<span className="muted" style={{ fontSize: '1.6rem' }}> / {results.length}</span></div>
          <p className="muted">{Math.round((correct / Math.max(1, results.length)) * 100)}% correct</p>
          {missed.length > 0 && (
            <div style={{ marginTop: 22 }}>
              <h3 style={{ textAlign: 'left' }}>Worth another look</h3>
              <div className="missed-list">
                {missed.map(({ card }, i) => (
                  <div key={i} className="missed-item"><strong>{card.french}</strong><span className="muted">{card.english}</span></div>
                ))}
              </div>
            </div>
          )}
          <div className="row wrap" style={{ justifyContent: 'center', marginTop: 24 }}>
            <button className="btn btn-primary" onClick={build}>Practice again</button>
            <button className="btn btn-secondary" onClick={() => setCards(null)}>Change settings</button>
          </div>
        </div>
      </div>
    );
  }

  // ---------- Card ----------
  const card = cards[index];
  const enToFr = card.direction === 'en-to-fr';
  const prompt = enToFr ? card.english : card.french;
  const answerText = enToFr ? card.french : card.english;

  return (
    <div className="session">
      <div className="session-top">
        <button className="btn btn-ghost btn-sm" onClick={() => { if (window.confirm('End this session? Answers so far are already saved.')) setCards(null); }}>✕ End</button>
        <ProgressBar value={index} max={cards.length} />
        <span className="muted small">{index + 1} / {cards.length}</span>
      </div>
      <Alert message={error} onDismiss={() => setError(null)} />

      <div className={`flashcard ${revealed ? 'revealed' : ''}`} onClick={() => setRevealed(true)} role="button" tabIndex={0} aria-label="Show answer">
        <div className="flash-dir">{enToFr ? 'English → French' : 'French → English'}</div>
        <div className="flash-front">{prompt || '—'}</div>
        {revealed ? (
          <>
            <div className="flash-divider" />
            <div className="flash-back">{answerText}</div>
          </>
        ) : (
          <div className="flash-hint">Tap the card to see the answer</div>
        )}
      </div>

      {/* Kept in the layout (just hidden) before reveal so nothing jumps when the answer shows. */}
      <div className="answer-row" style={{ visibility: revealed ? 'visible' : 'hidden' }} aria-hidden={!revealed}>
        <button className="btn btn-bad" onClick={() => answer(false)} tabIndex={revealed ? 0 : -1}>✘ Didn't know it</button>
        <button className="btn btn-ok" onClick={() => answer(true)} tabIndex={revealed ? 0 : -1}>✔ Got it</button>
      </div>
      <p className="kbd-hints">
        {revealed ? <><kbd>←</kbd> didn't know · <kbd>→</kbd> got it</> : <><kbd>Space</kbd> show answer</>}
      </p>
    </div>
  );
}

export const Route = createFileRoute('/flashcards')({ component: Flashcards });
