import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, createFileRoute } from '@tanstack/react-router';
import { api } from '../api.js';
import { setReading } from '../store.js';
import { Alert, Chip, Empty, PageHeader, Spinner } from '../ui.jsx';

const STATUS_LABEL = { completed: 'Ready', running: 'Writing…', pending: 'Queued', queued: 'Queued', failed: 'Failed' };

export default function Stories() {
  const navigate = useNavigate();
  const [words, setWords] = useState([]);
  const [stories, setStories] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [selectedWords, setSelectedWords] = useState(new Set());
  const [selectedCategories, setSelectedCategories] = useState(new Set());
  const [showWords, setShowWords] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const [w, s] = await Promise.all([api('/api/words'), api('/api/stories')]);
    setWords(w.words);
    setStories(s.stories);
  }

  useEffect(() => {
    refresh().catch((e) => setError(e.message)).finally(() => setLoaded(true));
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
      setSelectedWords(new Set());
      setSelectedCategories(new Set());
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function openStory(story) {
    if (!story.readingId) return;
    try {
      const r = await api(`/api/readings/${story.readingId}`);
      setReading({ id: r.reading.id, name: r.reading.name, text: r.reading.text });
      navigate({ to: '/reading' });
    } catch (err) {
      setError(err.message);
    }
  }

  const focus = [
    selectedCategories.size && `${selectedCategories.size} categor${selectedCategories.size === 1 ? 'y' : 'ies'}`,
    selectedWords.size && `${selectedWords.size} word${selectedWords.size === 1 ? '' : 's'}`,
  ].filter(Boolean).join(' and ');

  return (
    <div>
      <PageHeader
        title="Stories"
        subtitle="Get a short French story written around your word bank. At least half of its words come from words you're learning, and it's saved to your readings automatically."
      />
      <Alert message={error} onDismiss={() => setError(null)} />

      {loaded && words.length === 0 && !error ? (
        <div className="card">
          <Empty icon="✍️" title="Add some words first" actions={<Link to="/bank" className="btn btn-primary">Go to word bank</Link>}>
            Stories are built from the words in your word bank.
          </Empty>
        </div>
      ) : (
        <div className="card">
          <div className="card-head"><h2>New story</h2></div>
          <div className="stack">
            {categories.length > 0 && (
              <div className="field">
                <span className="field-label">Focus on categories <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></span>
                <div className="chips">
                  {categories.map((c) => (
                    <Chip key={c} selected={selectedCategories.has(c)} onClick={() => toggle(setSelectedCategories)(c)}>
                      <span className="category">{c}</span>
                    </Chip>
                  ))}
                </div>
              </div>
            )}
            {words.length > 0 && (
              <div className="field">
                <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start', marginLeft: -10 }} onClick={() => setShowWords(!showWords)}>
                  {showWords ? '▾' : '▸'} Include specific words {selectedWords.size > 0 && `(${selectedWords.size})`}
                </button>
                {showWords && (
                  <div className="chips pick-list">
                    {words.map((w) => (
                      <Chip key={w.id} selected={selectedWords.has(w.id)} onClick={() => toggle(setSelectedWords)(w.id)}>
                        {w.french}
                      </Chip>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="row wrap">
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Title (optional)" className="grow" aria-label="Story title" />
              <button className="btn btn-primary" onClick={generate} disabled={busy || words.length === 0}>
                {busy ? <><Spinner /> Starting…</> : '✨ Write a story'}
              </button>
            </div>
            <p className="summary-line">
              {focus ? `The story will focus on ${focus}.` : 'Nothing selected — the story will draw from your whole word bank.'}
            </p>
          </div>
        </div>
      )}

      {stories.length > 0 && (
        <>
          <div className="section-title"><h2>Your stories</h2><span className="count">{stories.length}</span></div>
          <div className="stack">
            {stories.map((s) => (
              <div key={s.id} className="card story-card">
                <div className="row wrap">
                  <h3 className="grow">{s.name}</h3>
                  {s.bankCoveragePercent != null && <span className="muted small">{s.bankCoveragePercent}% from your word bank</span>}
                  <span className={`badge ${s.status}`}>
                    {(s.status === 'running' || s.status === 'pending' || s.status === 'queued') && <Spinner />}
                    {STATUS_LABEL[s.status] ?? s.status}
                  </span>
                </div>
                {s.status === 'failed' && <p className="story-error">{s.error || 'The story could not be generated.'}</p>}
                {s.status === 'completed' && (
                  <>
                    {s.text && <p className="story-preview">{s.text}</p>}
                    <div><button className="btn btn-secondary" onClick={() => openStory(s)} disabled={!s.readingId}>🎧 Read &amp; listen →</button></div>
                  </>
                )}
                {s.status !== 'completed' && s.status !== 'failed' && (
                  <p className="muted small">The story is being written in the background. It usually takes under a minute; this page updates automatically.</p>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export const Route = createFileRoute('/stories')({ component: Stories });
