import React, { useEffect, useMemo, useState } from 'react';
import { Link, createFileRoute } from '@tanstack/react-router';
import { api } from '../api.js';
import { Alert, Chip, Empty, PageHeader, ProgressBar, Spinner } from '../ui.jsx';
import { addToBank, pendingCount, usePending } from '../pending.js';

export default function Bank() {
  const [words, setWords] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [target, setTarget] = useState(20);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(null);
  const pending = usePending();
  const pendingWords = pending.jobs.flatMap((j) => j.words);
  const [error, setError] = useState(null);

  async function refresh() {
    const r = await api('/api/words');
    setWords(r.words);
    setTarget(r.completionTarget);
  }

  // Reload on mount and whenever a queued add finishes (pending.version bumps).
  useEffect(() => {
    refresh().catch((e) => setError(e.message)).finally(() => setLoaded(true));
  }, [pending.version]);

  function addWord(e) {
    e?.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput('');
    addToBank([text]).catch(() => {}); // progress + result shown by the app-wide queue
  }

  async function remove(w) {
    if (!window.confirm(`Remove “${w.french}” from your word bank? Its progress will be lost.`)) return;
    try {
      await api(`/api/words/${w.id}`, { method: 'DELETE' });
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  }

  const categories = useMemo(() => [...new Set(words.map((w) => w.category))].sort(), [words]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map();
    for (const w of words) {
      if (category && w.category !== category) continue;
      if (q && !`${w.french} ${w.english}`.toLowerCase().includes(q)) continue;
      if (!map.has(w.category)) map.set(w.category, []);
      map.get(w.category).push(w);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [words, query, category]);

  const mastered = words.filter((w) => w.completed).length;

  return (
    <div>
      <PageHeader
        title="Word bank"
        subtitle={
          words.length
            ? `${words.length} word${words.length === 1 ? '' : 's'} · ${mastered} mastered. A word is mastered after ${target} correct answers in each direction.`
            : 'Save words while you read, or add them here. Verbs come with their conjugations.'
        }
        actions={words.length > 0 && <Link to="/flashcards" className="btn btn-primary">Practice flashcards →</Link>}
      />
      <Alert message={error} onDismiss={() => setError(null)} />

      <form className="card add-bar" onSubmit={addWord}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Add a French word, e.g. « parler » or « la fenêtre »"
          aria-label="French word to add"
        />
        <button className="btn btn-primary" type="submit" disabled={!input.trim()}>Add word</button>
      </form>

      {pendingWords.length > 0 && (
        <section>
          <div className="pending-note">
            <Spinner />
            <strong>Adding {pendingCount(pending)} word{pendingCount(pending) === 1 ? '' : 's'}…</strong>
            <span className="muted small">Translating, categorizing and conjugating takes a minute or two. They'll appear below automatically.</span>
          </div>
          <div className="word-grid">
            {pendingWords.map((w, i) => (
              <div key={`${w}-${i}`} className="word-card pending">
                <div className="word-fr">{w}</div>
                <div className="skeleton" style={{ width: '45%' }} />
                <div className="skeleton" style={{ width: '80%' }} />
              </div>
            ))}
          </div>
        </section>
      )}

      {words.length > 0 && (
        <div className="row wrap" style={{ margin: '20px 0 4px' }}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search…"
            aria-label="Search words"
            style={{ width: 200 }}
          />
          <div className="chips">
            <Chip selected={!category} onClick={() => setCategory(null)}>All</Chip>
            {categories.map((c) => (
              <Chip key={c} selected={category === c} onClick={() => setCategory(category === c ? null : c)}>
                <span className="category">{c}</span>
              </Chip>
            ))}
          </div>
        </div>
      )}

      {loaded && words.length === 0 && pendingWords.length === 0 && !error && (
        <div className="card" style={{ marginTop: 16 }}>
          <Empty
            icon="📚"
            title="Your word bank is empty"
            actions={<Link to="/reading" className="btn btn-secondary">Go to reading</Link>}
          >
            Add a word above, or press and hold any word while reading to save it here.
          </Empty>
        </div>
      )}

      {words.length > 0 && groups.length === 0 && <p className="muted" style={{ marginTop: 20 }}>No words match your search.</p>}

      {groups.map(([cat, list]) => (
        <section key={cat}>
          <div className="section-title">
            <h2 className="category">{cat}</h2>
            <span className="count">{list.length}</span>
          </div>
          <div className="word-grid">
            {list.map((w) => (
              <div key={w.id} className={`word-card ${w.completed ? 'mastered' : ''}`}>
                <div className="word-head">
                  <div className="grow">
                    <div className="word-fr">{w.french}</div>
                    <div className="word-en">{w.english}</div>
                  </div>
                  {w.completed && <span className="badge mastered">✓ Mastered</span>}
                  <button className="btn btn-ghost btn-icon" onClick={() => remove(w)} title="Remove word" aria-label={`Remove ${w.french}`}>✕</button>
                </div>
                <div className="word-progress">
                  <ProgressBar label="EN → FR" value={Math.min(w.enToFr, target)} max={target} />
                  <ProgressBar label="FR → EN" value={Math.min(w.frToEn, target)} max={target} />
                </div>
                {w.isVerb && Object.keys(w.conjugations ?? {}).length > 0 && (
                  <details className="conj">
                    <summary>Conjugations</summary>
                    {Object.entries(w.conjugations).map(([tense, forms]) => (
                      <div key={tense} className="conj-tense">
                        <em>{tense}</em>
                        <div className="conj-forms">
                          {(forms ?? []).map((f) => <span key={f}>{f}</span>)}
                        </div>
                      </div>
                    ))}
                  </details>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export const Route = createFileRoute('/bank')({ component: Bank });
