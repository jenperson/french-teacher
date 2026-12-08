import { Link, createFileRoute } from '@tanstack/react-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, blobToBase64 } from '../api.js';
import { useReading, setReading } from '../store.js';
import { Alert, Empty, Segmented, Spinner, Toast, useToast } from '../ui.jsx';
import { addToBank, pendingCount, usePending } from '../pending.js';

const PACES = [
  { value: 'very-slow', label: 'Very slow' },
  { value: 'slow', label: 'Slow' },
  { value: 'moderate', label: 'Normal' },
  { value: 'fast', label: 'Fast' },
  { value: 'very-fast', label: 'Very fast' },
];
const LONG_PRESS_MS = 450;

function splitTokens(text) {
  return text.split(/(\s+)/).filter((p) => p.length > 0);
}

/** Strip surrounding punctuation so "maison," is spoken / saved as "maison". */
function cleanWord(tok) {
  return tok.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') || tok;
}

/** Matching key: lowercase, no accents, no elided article ("l'école" -> "ecole"). */
function wordKey(w) {
  return (w || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/’/g, "'")
    .replace(/^(?:l|d|j|m|n|s|t|c|qu|jusqu|lorsqu|puisqu)'/, '')
    .replace(/[^a-zœæç'-]/g, '');
}

/** Every form the bank "knows" (headword + last word of each conjugated form) -> its bank entry. */
function knownKeys(bankWords) {
  const keys = new Map();
  for (const w of bankWords) {
    const add = (k) => { if (k && !keys.has(k)) keys.set(k, w); };
    add(wordKey(w.french.replace(/^(le|la|les|un|une|des)\s+/i, '')));
    for (const forms of Object.values(w.conjugations ?? {})) {
      for (const f of forms ?? []) add(wordKey(f.split(/\s+/).pop()));
    }
  }
  return keys;
}

/** The sentence around token i, used to translate a word in context. */
function sentenceAround(tokens, i) {
  const end = (t) => /[.!?…]["»”)]*$/.test(t);
  let a = i;
  while (a > 0 && !end(tokens[a - 1])) a -= 1;
  let b = i;
  while (b < tokens.length - 1 && !end(tokens[b])) b += 1;
  return tokens.slice(a, b + 1).join('').replace(/\s+/g, ' ').trim();
}

const BATCH_MAX = 100;

// Function words skipped by "Select all new words" (still selectable by tapping).
const STOPWORDS = new Set(`le la les l un une des du de d au aux a à et ou mais donc or ni car
je j tu il elle on nous vous ils elles me m te t se s lui leur y en ce c cet cette ces
mon ma mes ton ta tes son sa ses notre nos votre vos leurs qui que qu quoi dont ou où
ne n pas plus dans sur sous avec pour par sans chez vers est sont ai as a ont`
  .split(/\s+/).map(wordKey));

export default function Reading() {
  const reading = useReading();
  const [text, setText] = useState(reading.text ?? '');
  const [editing, setEditing] = useState(false);
  const [pace, setPace] = useState('slow');
  const [busy, setBusy] = useState(null); // null | 'audio' | 'check'
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null); // pronunciation results: [{ start, end, status }] sorted by start
  const [recording, setRecording] = useState(false);
  const [saveName, setSaveName] = useState(reading.name ?? '');
  const [readings, setReadings] = useState([]);
  const [pressing, setPressing] = useState(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(() => new Map()); // key -> word as written
  const [bankWords, setBankWords] = useState([]);
  const pending = usePending();
  const adding = pendingCount(pending);
  const [toast, setToast, clearToast] = useToast();
  const audioRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const pressTimer = useRef(null);
  const longPressed = useRef(false);

  useEffect(() => {
    setText(reading.text ?? '');
    setSaveName(reading.name ?? '');
    setStatus(null);
    setEditing(!reading.text);
    setSelecting(!!reading.selectMode && !!reading.text);
    setSelected(new Map());
  }, [reading]);

  function refreshBank() {
    return api('/api/words').then((r) => setBankWords(r.words)).catch(() => {});
  }
  useEffect(() => { refreshBank(); }, [pending.version]);
  const known = useMemo(() => knownKeys(bankWords), [bankWords]);
  const addingKeys = useMemo(() => new Set(pending.jobs.flatMap((j) => j.words.map(wordKey))), [pending.jobs]);
  const [view, setView] = useState('bank'); // what the text highlights: 'off' | 'bank' | 'pron'
  const discardRef = useRef(false); // set when a recording is cancelled or restarted
  const [card, setCard] = useState(null); // word card: { tokIndex, word, key, sentence, left, top }
  const [meanings, setMeanings] = useState({}); // `${key}|${sentence}` -> translation | 'loading' | { error }
  const bodyRef = useRef(null);
  const cardRef = useRef(null);

  const tokens = useMemo(() => splitTokens(text), [text]);

  // Unique content words in the text (function words like "la", "et" don't count).
  const vocab = useMemo(() => {
    const m = new Map();
    for (const tok of tokens) {
      if (/^\s+$/.test(tok)) continue;
      const w = cleanWord(tok);
      const k = wordKey(w);
      if (k && !STOPWORDS.has(k) && !m.has(k)) m.set(k, w);
    }
    return m;
  }, [tokens]);
  const knownCount = useMemo(() => [...vocab.keys()].filter((k) => known.has(k)).length, [vocab, known]);
  const newWords = useMemo(
    () => [...vocab].filter(([k]) => !known.has(k) && !addingKeys.has(k)).map(([, w]) => w),
    [vocab, known, addingKeys],
  );

  function addAllNew() {
    for (let i = 0; i < newWords.length; i += BATCH_MAX) addWords(newWords.slice(i, i + BATCH_MAX));
  }

  useEffect(() => {
    api('/api/readings').then((r) => setReadings(r.readings)).catch(() => {});
  }, [reading.id]);

  useEffect(() => () => audioRef.current?.pause(), []);

  const hasText = text.trim().length > 0;
  const dirty = text !== (reading.text ?? '') || saveName !== (reading.name ?? '');

  const score = useMemo(() => {
    if (!status) return null;
    const count = (st) => status.filter((r) => r.status === st).length;
    return { correct: count('correct'), needs: count('needs-practice'), skipped: count('skipped'), notRead: count('not-read') };
  }, [status]);
  // Pronunciation view only makes sense while there are results.
  const shownView = view === 'pron' && !status ? 'bank' : view;

  async function play(snippet) {
    if (!snippet?.trim()) return;
    setBusy('audio');
    setError(null);
    try {
      const res = await api('/api/tts', { method: 'POST', body: { text: snippet, pace } });
      if (audioRef.current) audioRef.current.pause();
      const audio = new Audio(`data:${res.mime};base64,${res.audio}`);
      audioRef.current = audio;
      await audio.play();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  }

  function stopAudio() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
  }

  function onWordPointerDown(word, idx) {
    longPressed.current = false;
    if (selecting) return;
    setPressing(idx);
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      setPressing(null);
      addWords([word]);
    }, LONG_PRESS_MS);
  }

  function onWordPointerUp() {
    clearTimeout(pressTimer.current);
    setPressing(null);
  }

  function addWords(list) {
    // Runs in the app-wide queue (header shows progress); errors are reported there too.
    addToBank(list).catch(() => {});
  }

  function toggleSelect(word) {
    const k = wordKey(word);
    if (!k) return;
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(k)) next.delete(k);
      else next.set(k, word);
      return next;
    });
  }

  function selectAllNew() {
    setSelected(new Map([...vocab].filter(([k]) => !known.has(k))));
  }

  function addSelected() {
    const list = [...selected.values()];
    setSelecting(false);
    setSelected(new Map());
    addWords(list);
  }

  function onWordClick(word, e, tokIndex) {
    if (selecting) {
      toggleSelect(word);
      return;
    }
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    play(cleanWord(word) || word);
    openCard(word, e.currentTarget, tokIndex);
  }

  function openCard(word, el, tokIndex) {
    const body = bodyRef.current;
    if (!body) return;
    const b = body.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const width = Math.min(320, b.width - 16);
    const left = Math.max(8, Math.min(r.left - b.left + r.width / 2 - width / 2, b.width - width - 8));
    const key = wordKey(word);
    const sentence = sentenceAround(tokens, tokIndex);
    setCard({ tokIndex, word, key, sentence, left, width, top: r.bottom - b.top + 6 });
    const mk = `${key}|${sentence}`;
    if (!known.has(key) && !meanings[mk]) {
      setMeanings((m) => ({ ...m, [mk]: 'loading' }));
      api('/api/translate', { method: 'POST', body: { word, sentence } })
        .then((res) => setMeanings((m) => ({ ...m, [mk]: res })))
        .catch((err) => setMeanings((m) => ({ ...m, [mk]: { error: err.message } })));
    }
  }

  // Close the word card on Escape, on a tap elsewhere, or when the text/mode changes.
  useEffect(() => {
    if (!card) return undefined;
    const onKey = (e) => e.key === 'Escape' && setCard(null);
    const onDown = (e) => {
      if (cardRef.current?.contains(e.target) || e.target.closest?.('.word')) return;
      setCard(null);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [card]);
  useEffect(() => setCard(null), [text, editing, selecting, recording]);

  async function startRecording() {
    setError(null);
    try {
      stopAudio();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      discardRef.current = false;
      recorder.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (discardRef.current) return; // cancelled or restarted: don't check this take
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const base64 = await blobToBase64(blob);
        setBusy('check');
        try {
          const res = await api('/api/transcribe', {
            method: 'POST',
            body: { audio: `data:${blob.type};base64,${base64}`, filename: 'recording.webm', expectedText: text },
          });
          const results = res.words
            .filter((w) => Number.isInteger(w.start))
            .map((w) => ({ start: w.start, end: w.end, status: w.status }))
            .sort((a, b) => a.start - b.start);
          if (!results.some((r) => r.status !== 'not-read')) {
            setError("We couldn't hear any of the text. Check your microphone and try again.");
            return;
          }
          setStatus(results);
          setView('pron');
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy(null);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setStatus(null);
      setEditing(false);
      setRecording(true);
    } catch (err) {
      setError(`Microphone unavailable: ${err.message}`);
    }
  }

  function stopAndCheck() {
    recorderRef.current?.stop();
    setRecording(false);
  }

  function cancelRecording() {
    discardRef.current = true;
    recorderRef.current?.stop();
    setRecording(false);
  }

  async function startOver() {
    cancelRecording();
    await startRecording();
  }

  function clearResults() {
    setStatus(null);
    setView('bank');
  }

  async function saveReading() {
    const name = saveName.trim() || 'Untitled reading';
    setError(null);
    try {
      const r = reading.id
        ? await api(`/api/readings/${reading.id}`, { method: 'PUT', body: { name, text } })
        : await api('/api/readings', { method: 'POST', body: { name, text } });
      setReading({ id: r.reading.id, name: r.reading.name, text: r.reading.text });
      setToast('✓ Reading saved');
    } catch (err) {
      setError(err.message);
    }
  }

  async function deleteReading() {
    if (!reading.id) return;
    if (!window.confirm(`Delete “${reading.name}”? If it came from a story, the story is removed too. This can't be undone.`)) return;
    try {
      await api(`/api/readings/${reading.id}`, { method: 'DELETE' });
      setReading({ id: null, name: null, text });
      setToast('Reading deleted');
    } catch (err) {
      setError(err.message);
    }
  }

  async function openReading(id) {
    try {
      const r = await api(`/api/readings/${id}`);
      setReading({ id: r.reading.id, name: r.reading.name, text: r.reading.text });
    } catch (err) {
      setError(err.message);
    }
  }

  function newReading() {
    stopAudio();
    setReading({ id: null, name: null, text: '' });
  }

  let wordIndex = -1;
  let charPos = 0;
  let resultPos = 0;

  return (
    <div>
      {/* Document bar: name, save, open */}
      <div className="doc-bar">
        <input
          value={saveName}
          onChange={(e) => setSaveName(e.target.value)}
          placeholder="Untitled reading"
          className="name-input"
          aria-label="Reading name"
        />
        <button className="btn btn-secondary" onClick={saveReading} disabled={!hasText}>
          {reading.id ? (dirty ? 'Save changes' : 'Saved') : 'Save'}
        </button>
        {readings.length > 0 && (
          <select value="" onChange={(e) => e.target.value && openReading(e.target.value)} aria-label="Open a saved reading">
            <option value="">Open saved ({readings.length})…</option>
            {readings.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        )}
        {hasText && !editing && (
          <button className="btn btn-ghost" onClick={() => { setEditing(true); setSelecting(false); }} disabled={recording}>✎ Edit text</button>
        )}
        <button className="btn btn-ghost" onClick={newReading}>+ New</button>
        {reading.id && <button className="btn btn-danger" onClick={deleteReading}>Delete</button>}
      </div>

      <Alert message={error} onDismiss={() => setError(null)} />

      <div className="card reader">
        {/* Player toolbar */}
        {hasText && !editing && selecting && (
          <div className="reader-toolbar select-bar">
            <strong>{selected.size ? `${selected.size} word${selected.size === 1 ? '' : 's'} selected` : 'Tap the words you want to save'}</strong>
            <button className="btn btn-ghost btn-sm" onClick={selectAllNew}>Select all new words</button>
            {selected.size > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setSelected(new Map())}>Clear</button>}
            <span className="spacer" />
            <button className="btn btn-ghost" onClick={() => { setSelecting(false); setSelected(new Map()); }}>Cancel</button>
            <button className="btn btn-primary" onClick={addSelected} disabled={!selected.size || selected.size > BATCH_MAX}>
              {selected.size > BATCH_MAX ? `Max ${BATCH_MAX} at a time` : `Add ${selected.size || ''} to word bank`}
            </button>
          </div>
        )}
        {hasText && !editing && !selecting && (
          <div className="reader-toolbar">
            {busy === 'audio' ? (
              <button className="btn btn-primary" disabled><Spinner /> Loading…</button>
            ) : (
              <button className="btn btn-primary" onClick={() => play(text)} disabled={recording || busy}>▶ Listen</button>
            )}
            <button className="btn btn-secondary btn-icon" onClick={stopAudio} title="Stop audio" aria-label="Stop audio">■</button>
            <span className="label">Speed</span>
            <Segmented label="Speed" options={PACES} value={pace} onChange={setPace} />
            <span className="spacer" />
            {recording ? (
              <>
                <button className="btn btn-record live" onClick={stopAndCheck}><span className="rec-dot" /> Stop &amp; check</button>
                <button className="btn btn-secondary" onClick={startOver} title="Throw away this take and start again from the top">↺ Start over</button>
                <button className="btn btn-ghost" onClick={cancelRecording}>Cancel</button>
              </>
            ) : busy === 'check' ? (
              <button className="btn btn-record" disabled><Spinner /> Checking…</button>
            ) : (
              <>
                <button className="btn btn-record" onClick={startRecording}>
                  <span className="rec-dot" /> {status ? 'Read it aloud again' : 'Read it aloud'}
                </button>
                <button className="btn btn-secondary" onClick={() => setSelecting(true)}>+ Save words</button>
              </>
            )}
          </div>
        )}

        {hasText && !editing && !selecting && !recording && (
          <div className="bank-bar">
            <span className="label">Highlight</span>
            <Segmented
              label="Highlight"
              value={shownView}
              onChange={setView}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'bank', label: 'Word bank' },
                ...(status ? [{ value: 'pron', label: 'Pronunciation' }] : []),
              ]}
            />
            {shownView === 'pron' && score ? (
              <>
                <span className="bank-stat">
                  🎤 <strong className="ok-text">{score.correct}</strong> correct ·{' '}
                  <strong className="bad-text">{score.needs + score.skipped}</strong> to practice
                  {score.notRead > 0 && <> · {score.notRead} not read yet</>}
                </span>
                <span className="spacer" />
                <button className="btn btn-secondary btn-sm" onClick={startRecording}>↺ Try again</button>
                <button className="btn btn-ghost btn-sm" onClick={clearResults}>Clear results</button>
              </>
            ) : vocab.size > 0 ? (
              <>
                <span className="bank-stat">
                  📚 <strong>{knownCount}</strong> of {vocab.size} word{vocab.size === 1 ? '' : 's'} in your word bank
                </span>
                <span className="spacer" />
                {newWords.length > 0 ? (
                  <button className="btn btn-secondary btn-sm" onClick={addAllNew}>
                    + Add all {newWords.length} new word{newWords.length === 1 ? '' : 's'}
                  </button>
                ) : (
                  <span className="muted small">{adding ? 'Adding the rest…' : '✓ All words saved'}</span>
                )}
              </>
            ) : null}
          </div>
        )}

        <div className="reader-body" ref={bodyRef}>
          {editing ? (
            <>
              <textarea
                className="editor"
                value={text}
                onChange={(e) => { setText(e.target.value); setStatus(null); }}
                placeholder="Paste or type some French text here…"
                autoFocus
              />
              <div className="row wrap" style={{ marginTop: 12 }}>
                <button className="btn btn-primary" onClick={() => setEditing(false)} disabled={!hasText}>Done</button>
                {!hasText && (
                  <span className="muted small">
                    or <Link to="/scan">scan a page</Link>
                    {readings.length > 0 && ' · or open a saved reading above'}
                  </span>
                )}
              </div>
            </>
          ) : !hasText ? (
            <Empty
              icon="📖"
              title="Nothing to read yet"
              actions={
                <>
                  <button className="btn btn-primary" onClick={() => setEditing(true)}>Paste text</button>
                  <Link to="/scan" className="btn btn-secondary">Scan a page</Link>
                </>
              }
            >
              Paste some French text, scan a page, or open one of your saved readings.
            </Empty>
          ) : (
            <div className={`reading-text ${shownView === 'bank' || selecting ? 'highlight-known' : ''} ${shownView === 'pron' ? 'highlight-pron' : ''}`}>
              {tokens.map((tok, i) => {
                const tokStart = charPos;
                charPos += tok.length;
                if (/^\s+$/.test(tok)) return <span key={i}>{tok}</span>;
                wordIndex += 1;
                const idx = wordIndex;
                // Pronunciation results are matched by character position, so punctuation tokens
                // ("!", "—", "«") and numbers can't shift them onto the wrong word.
                const sts = [];
                while (status && resultPos < status.length && status[resultPos].start < charPos) {
                  if (status[resultPos].start >= tokStart) sts.push(status[resultPos].status);
                  resultPos += 1;
                }
                const cls = sts.includes('needs-practice') ? 'w-needs'
                  : sts.includes('skipped') ? 'w-skipped'
                  : sts.includes('correct') ? 'w-correct'
                  : sts.includes('not-read') ? 'w-notread' : '';
                const word = cleanWord(tok);
                const k = wordKey(word);
                const inBank = known.has(k);
                const isAdding = !inBank && addingKeys.has(k);
                const sel = selecting && selected.has(k);
                return (
                  <span
                    key={i}
                    className={`word ${cls} ${pressing === idx ? 'pressing' : ''} ${card?.tokIndex === i ? 'active' : ''} ${inBank ? 'in-bank' : ''} ${isAdding ? 'adding' : ''} ${sel ? 'selected' : ''}`}
                    title={selecting ? (inBank ? 'Already in your word bank' : 'Tap to select') : 'Tap to hear it and see what it means'}
                    onPointerDown={() => onWordPointerDown(word, idx)}
                    onPointerUp={onWordPointerUp}
                    onPointerLeave={onWordPointerUp}
                    onContextMenu={(e) => e.preventDefault()}
                    onClick={(e) => onWordClick(word, e, i)}
                  >
                    {tok}
                  </span>
                );
              })}
            </div>
          )}
          {card && !editing && <WordCard
            ref={cardRef}
            card={card}
            entry={known.get(card.key)}
            meaning={meanings[`${card.key}|${card.sentence}`]}
            adding={addingKeys.has(card.key)}
            audioBusy={busy === 'audio'}
            onHear={() => play(card.word)}
            onAdd={() => addWords([card.word])}
            onClose={() => setCard(null)}
          />}
        </div>

        {hasText && !editing && (
          <div className="reader-foot">
            {adding > 0 && (
              <span className="status-line"><Spinner /> Adding {adding} word{adding === 1 ? '' : 's'} to your word bank — this can take a minute or two. Keep reading, or check the Word bank page.</span>
            )}
            {adding > 0 ? null : selecting ? (
              <>
                <span className="tip"><span className="swatch" style={{ background: 'var(--primary)' }} /> selected</span>
                <span className="tip"><span className="in-bank-sample">violet</span> already in your word bank</span>
              </>
            ) : recording ? (
              <span className="status-line" style={{ color: 'var(--accent)' }}>
                ● Recording — read from the top. Stumbled? Press “Start over”. Done? Press “Stop &amp; check”.
              </span>
            ) : busy === 'check' ? (
              <span className="status-line"><Spinner /> Checking your pronunciation…</span>
            ) : shownView === 'pron' ? (
              <>
                <span className="legend"><span className="sample w-correct">mot</span> said correctly</span>
                <span className="legend"><span className="sample w-needs">mot</span> said differently</span>
                <span className="legend"><span className="sample w-skipped">mot</span> skipped</span>
                <span className="legend"><span className="sample w-notread">mot</span> not read yet</span>
                <span className="spacer" />
                <span>Tap a red word to hear it said correctly.</span>
              </>
            ) : (
              <>
                <span className="tip"><kbd>Tap</kbd> a word to hear it and see its meaning</span>
                <span className="tip"><kbd>Hold</kbd> a word to save it</span>
                {shownView === 'bank' && knownCount > 0 && <span className="tip"><span className="in-bank-sample">violet</span> = in your word bank</span>}
              </>
            )}
          </div>
        )}
      </div>

      <Toast message={toast} onDone={clearToast} />
    </div>
  );
}

const POS_LABEL = { noun: 'noun', verb: 'verb', adjective: 'adj.', adverb: 'adv.', pronoun: 'pron.', preposition: 'prep.', article: 'article', conjunction: 'conj.' };

const WordCard = React.forwardRef(function WordCard({ card, entry, meaning, adding, audioBusy, onHear, onAdd, onClose }, ref) {
  let body;
  if (entry) {
    body = (
      <>
        <div className="wc-meaning">{entry.english}</div>
        {wordKey(entry.french.replace(/^(le|la|les|l'|un|une)\s*/i, '')) !== card.key && <div className="wc-note">from <strong>{entry.french}</strong></div>}
      </>
    );
  } else if (!meaning || meaning === 'loading') {
    body = <div className="wc-note"><Spinner /> Looking it up…</div>;
  } else if (meaning.error) {
    body = <div className="wc-note" style={{ color: 'var(--accent)' }}>Couldn't translate this word.</div>;
  } else {
    body = (
      <>
        <div className="wc-meaning">{meaning.english || '—'}</div>
        <div className="wc-note">
          {meaning.lemma && wordKey(meaning.lemma.replace(/^(le|la|les|l'|un|une)\s*/i, '')) !== card.key && <><strong>{meaning.lemma}</strong> · </>}
          {POS_LABEL[meaning.partOfSpeech] ?? meaning.partOfSpeech}
          {meaning.note && <> · {meaning.note}</>}
        </div>
      </>
    );
  }
  return (
    <div className="word-card-pop" ref={ref} style={{ left: card.left, top: card.top, width: card.width }} role="dialog" aria-label={`About “${card.word}”`}>
      <div className="wc-head">
        <span className="wc-word">{card.word}</span>
        <button className="btn btn-secondary btn-icon" onClick={onHear} disabled={audioBusy} title="Hear it again" aria-label="Hear it again">
          {audioBusy ? <Spinner /> : '🔊'}
        </button>
        <span className="spacer" />
        <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close">✕</button>
      </div>
      {body}
      <div className="wc-actions">
        {entry ? (
          <span className="badge in-bank">✓ In your word bank</span>
        ) : adding ? (
          <span className="badge running"><Spinner /> Adding to word bank…</span>
        ) : (
          <button className="btn btn-primary btn-sm" onClick={onAdd}>+ Add to word bank</button>
        )}
      </div>
    </div>
  );
});

export const Route = createFileRoute('/reading')({ component: Reading });
