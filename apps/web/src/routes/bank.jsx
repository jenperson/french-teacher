import React, { useEffect, useMemo, useState } from 'react';
import { Link , createFileRoute} from '@tanstack/react-router';
import { api } from '../api.js';

export default function Bank() {
  const [words, setWords] = useState([]);
  const [target, setTarget] = useState(20);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function refresh() {
    const r = await api('/api/words');
    setWords(r.words);
    setTarget(r.completionTarget);
  }

  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, []);

  async function addWord() {
    const text = input.trim();
    if (!text) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/words', { method: 'POST', body: { text } });
      setInput('');
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    try {
      await api(`/api/words/${id}`, { method: 'DELETE' });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  }

  const groups = useMemo(() => {
    const map = new Map();
    for (const w of words) {
      if (!map.has(w.category)) map.set(w.category, []);
      map.get(w.category).push(w);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [words]);

  return (
    <div>
      <h1>Word bank</h1>
      <div className="row">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addWord()}
          placeholder="Add a French word (verbs expand into conjugations)…"
          className="grow"
        />
        <button onClick={addWord} disabled={busy || !input.trim()}>{busy ? 'Adding…' : 'Add word'}</button>
        <Link to="/flashcards" className="nav-btn-link">Practice flashcards →</Link>
      </div>
      {error && <p className="error">{error}</p>}
      <p className="muted small">
        A word is “completed” after {target} correct identifications in each direction (English → French and French → English).
      </p>
      {groups.length === 0 && <p className="muted">No words yet. Press and hold words in reading mode, or add one above.</p>}
      {groups.map(([category, list]) => (
        <div key={category} className="panel">
          <h2 className="category">{category} <span className="muted">({list.length})</span></h2>
          <div className="word-grid">
            {list.map((w) => (
              <div key={w.id} className="word-card">
                <div className="word-head">
                  <strong>{w.french}</strong>
                  {w.completed && <span className="badge">completed</span>}
                  <button className="link danger" onClick={() => remove(w.id)}>delete</button>
                </div>
                <div className="muted small">{w.english}</div>
                <div className="progress">
                  <span>EN→FR {w.enToFr}/{target}</span>
                  <span>FR→EN {w.frToEn}/{target}</span>
                </div>
                {w.isVerb && Object.keys(w.conjugations ?? {}).length > 0 && (
                  <details>
                    <summary>Conjugations</summary>
                    {Object.entries(w.conjugations).map(([tense, forms]) => (
                      <div key={tense} className="conj">
                        <em>{tense}</em>: {(forms ?? []).join(', ')}
                      </div>
                    ))}
                  </details>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export const Route = createFileRoute('/bank')({ component: Bank });
