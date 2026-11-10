import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate , createFileRoute} from '@tanstack/react-router';
import { api } from '../api.js';
import { setReading } from '../store.js';

export default function Stories() {
  const navigate = useNavigate();
  const [words, setWords] = useState([]);
  const [stories, setStories] = useState([]);
  const [selectedWords, setSelectedWords] = useState(new Set());
  const [selectedCategories, setSelectedCategories] = useState(new Set());
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const [w, s] = await Promise.all([api('/api/words'), api('/api/stories')]);
    setWords(w.words);
    setStories(s.stories);
  }

  useEffect(() => {
    refresh().catch((e) => setError(e.message));
    const t = setInterval(() => {
      api('/api/stories').then((s) => setStories(s.stories)).catch(() => {});
    }, 3000);
    return () => clearInterval(t);
  }, []);

  const categories = useMemo(() => [...new Set(words.map((w) => w.category))].sort(), [words]);

  function toggle(setter) {
    return (id) =>
      setter((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
  }

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      await api('/api/stories', {
        method: 'POST',
        body: {
          name: name.trim() || undefined,
          wordIds: [...selectedWords],
          categories: [...selectedCategories],
        },
      });
      setName('');
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function openStory(story) {
    if (!story.readingId) return;
    const r = await api(`/api/readings/${story.readingId}`);
    setReading({ id: r.reading.id, name: r.reading.name, text: r.reading.text });
    navigate({ to: '/reading' });
  }

  return (
    <div>
      <h1>Story generation</h1>
      <p className="muted">
        Pick words or categories from your word bank — or nothing at all. A Mistral Agent writes a French story where at
        least 50% of the words come from your bank (verified with a tool call), running as a background workflow, and the
        result is saved automatically to reading mode.
      </p>
      {error && <p className="error">{error}</p>}
      <div className="panel">
        <div className="row">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Story name (optional)" className="grow" />
          <button onClick={generate} disabled={busy || words.length === 0}>
            {busy ? 'Starting…' : 'Generate story'}
          </button>
        </div>
        {words.length === 0 && <p className="muted">Add words to your word bank first.</p>}
        {categories.length > 0 && (
          <div>
            <h3>Categories</h3>
            <div className="row wrap">
              {categories.map((c) => (
                <label key={c}>
                  <input type="checkbox" checked={selectedCategories.has(c)} onChange={() => toggle(setSelectedCategories)(c)} /> {c}
                </label>
              ))}
            </div>
          </div>
        )}
        {words.length > 0 && (
          <details>
            <summary>Select individual words ({selectedWords.size} selected)</summary>
            <div className="select-list">
              {words.map((w) => (
                <label key={w.id} className="row">
                  <input type="checkbox" checked={selectedWords.has(w.id)} onChange={() => toggle(setSelectedWords)(w.id)} />
                  {w.french} <span className="muted">— {w.english}</span>
                </label>
              ))}
            </div>
          </details>
        )}
      </div>
      <h2>Stories</h2>
      {stories.length === 0 && <p className="muted">No stories yet.</p>}
      {stories.map((s) => (
        <div key={s.id} className="panel">
          <div className="row">
            <strong>{s.name}</strong>
            <span className={`badge ${s.status}`}>{s.status}</span>
            {s.bankCoveragePercent != null && <span className="muted small">bank coverage: {s.bankCoveragePercent}%</span>}
          </div>
          {s.status === 'failed' && <p className="error">{s.error}</p>}
          {s.status === 'completed' && (
            <>
              <p className="extracted">{s.text}</p>
              <button onClick={() => openStory(s)}>Open in reading mode →</button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

export const Route = createFileRoute('/stories')({ component: Stories });
