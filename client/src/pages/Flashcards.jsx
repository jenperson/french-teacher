import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';

export default function Flashcards() {
  const [words, setWords] = useState([]);
  const [target, setTarget] = useState(20);
  const [mode, setMode] = useState('random');
  const [count, setCount] = useState(20);
  const [category, setCategory] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [cards, setCards] = useState(null);
  const [error, setError] = useState(null);

  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [results, setResults] = useState([]); // {direction, correct}

  useEffect(() => {
    api('/api/words').then((r) => {
      setWords(r.words);
      setTarget(r.completionTarget);
    }).catch((e) => setError(e.message));
  }, []);

  const categories = useMemo(() => [...new Set(words.map((w) => w.category))].sort(), [words]);

  function toggleSelected(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function build() {
    setError(null);
    try {
      const body = { mode, count };
      if (mode === 'category') body.category = category;
      if (mode === 'select') body.wordIds = [...selected];
      const r = await api('/api/flashcards', { method: 'POST', body });
      setCards(r.cards);
      setIndex(0);
      setRevealed(false);
      setResults([]);
    } catch (err) {
      setError(err.message);
    }
  }

  function answer(correct) {
    const card = cards[index];
    const direction = card.direction;
    setResults((prev) => [...prev, { direction, correct }]);
    api(`/api/words/${card.id}/progress`, { method: 'POST', body: { direction, correct } }).catch((e) => setError(e.message));
    if (index + 1 >= cards.length) {
      setIndex(cards.length); // summary
    } else {
      setIndex(index + 1);
      setRevealed(false);
    }
  }

  function restart() {
    setCards(null);
    setIndex(0);
    setRevealed(false);
    setResults([]);
  }

  if (!cards) {
    return (
      <div>
        <h1>Flashcards</h1>
        {error && <p className="error">{error}</p>}
        <div className="panel">
          <div className="row">
            {['random', 'category', 'select'].map((m) => (
              <label key={m}>
                <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} /> {m}
              </label>
            ))}
          </div>
          <div className="row">
            <label>
              Number of words (5–50, default 20){' '}
              <input
                type="number" min={5} max={50} value={count}
                onChange={(e) => setCount(Number(e.target.value))}
              />
            </label>
          </div>
          {mode === 'category' && (
            <div className="row">
              <label>
                Category{' '}
                <select value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="">Choose…</option>
                  {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            </div>
          )}
          {mode === 'select' && (
            <div className="select-list">
              <p className="muted small">Select at least 5 words ({selected.size} selected):</p>
              {words.map((w) => (
                <label key={w.id} className="row">
                  <input type="checkbox" checked={selected.has(w.id)} onChange={() => toggleSelected(w.id)} />
                  {w.french} <span className="muted">— {w.english}</span>
                </label>
              ))}
            </div>
          )}
          <button onClick={build}>Start session</button>
        </div>
      </div>
    );
  }

  if (index >= cards.length) {
    const correct = results.filter((r) => r.correct).length;
    return (
      <div>
        <h1>Session complete</h1>
        <p>{correct} / {results.length} correct.</p>
        <button onClick={restart}>New session</button>
      </div>
    );
  }

  const card = { ...cards[index] };
  if (!card.direction) card.direction = Math.random() < 0.5 ? 'en-to-fr' : 'fr-to-en';
  cards[index] = card;
  const prompt = card.direction === 'en-to-fr' ? card.english : card.french;
  const answerText = card.direction === 'en-to-fr' ? card.french : card.english;

  return (
    <div>
      <h1>Flashcards</h1>
      {error && <p className="error">{error}</p>}
      <p className="muted">Card {index + 1} of {cards.length} · {card.direction === 'en-to-fr' ? 'English → French' : 'French → English'}</p>
      <div className="flashcard" onClick={() => setRevealed(!revealed)}>
        <div className="flash-front">{prompt || '—'}</div>
        {revealed && <div className="flash-back">{answerText}</div>}
        {!revealed && <div className="muted small">tap to reveal</div>}
      </div>
      {revealed && (
        <div className="row">
          <button className="ok-btn" onClick={() => answer(true)}>✔ Correct</button>
          <button className="bad-btn" onClick={() => answer(false)}>✘ Incorrect</button>
        </div>
      )}
    </div>
  );
}
