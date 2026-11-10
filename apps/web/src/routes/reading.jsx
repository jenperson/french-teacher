import { createFileRoute } from '@tanstack/react-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, blobToBase64 } from '../api.js';
import { useReading, setReading } from '../store.js';

const PACES = [
  { value: 'very-slow', label: 'Very slow' },
  { value: 'slow', label: 'Slow (default)' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'fast', label: 'Fast' },
  { value: 'very-fast', label: 'Very fast' },
];
const LONG_PRESS_MS = 450;

function splitTokens(text) {
  return text.split(/(\s+)/).filter((p) => p.length > 0);
}

export default function Reading() {
  const reading = useReading();
  const [text, setText] = useState(reading.text ?? '');
  const [editing, setEditing] = useState(false);
  const [pace, setPace] = useState('slow');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null);
  const [recording, setRecording] = useState(false);
  const [saveName, setSaveName] = useState(reading.name ?? '');
  const [readings, setReadings] = useState([]);
  const [bankMsg, setBankMsg] = useState(null);
  const audioRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const pressTimer = useRef(null);
  const longPressed = useRef(false);

  useEffect(() => {
    setText(reading.text ?? '');
    setSaveName(reading.name ?? '');
    setStatus(null);
    setEditing(false);
  }, [reading]);

  useEffect(() => {
    api('/api/readings').then((r) => setReadings(r.readings)).catch(() => {});
  }, [reading.id]);

  const tokens = useMemo(() => splitTokens(text), [text]);
  let wordIndex = -1;

  async function play(snippet) {
    if (!snippet?.trim()) return;
    setBusy(true);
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
      setBusy(false);
    }
  }

  function stopAudio() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
  }

  function onWordPointerDown(word) {
    longPressed.current = false;
    pressTimer.current = setTimeout(async () => {
      longPressed.current = true;
      try {
        const res = await api('/api/words', { method: 'POST', body: { text: word } });
        setBankMsg(res.alreadyExisted ? `"${word}" is already in your word bank` : `Added "${word}" to your word bank`);
      } catch (err) {
        setError(err.message);
      }
    }, LONG_PRESS_MS);
  }

  function onWordPointerUp() {
    clearTimeout(pressTimer.current);
  }

  function onWordClick(word) {
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    play(word);
  }

  async function toggleRecording() {
    setError(null);
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const base64 = await blobToBase64(blob);
        setBusy(true);
        try {
          const res = await api('/api/transcribe', {
            method: 'POST',
            body: { audio: `data:${blob.type};base64,${base64}`, filename: 'recording.webm', expectedText: text },
          });
          const map = {};
          for (const w of res.words) map[w.index] = w.status;
          setStatus(map);
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy(false);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (err) {
      setError(`Microphone unavailable: ${err.message}`);
    }
  }

  async function saveReading() {
    const name = saveName.trim() || 'Untitled reading';
    setError(null);
    try {
      if (reading.id) {
        const r = await api(`/api/readings/${reading.id}`, { method: 'PUT', body: { name, text } });
        setReading({ id: r.reading.id, name: r.reading.name, text: r.reading.text });
      } else {
        const r = await api('/api/readings', { method: 'POST', body: { name, text } });
        setReading({ id: r.reading.id, name: r.reading.name, text: r.reading.text });
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function deleteReading() {
    if (!reading.id) return;
    try {
      await api(`/api/readings/${reading.id}`, { method: 'DELETE' });
      setReading({ id: null, name: null, text });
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

  return (
    <div>
      <h1>Reading mode</h1>
      <div className="toolbar">
        <button onClick={() => play(text)} disabled={busy || !text.trim()}>▶ Read all</button>
        <button onClick={stopAudio}>■ Stop</button>
        <label>
          Speed{' '}
          <select value={pace} onChange={(e) => setPace(e.target.value)}>
            {PACES.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
        </label>
        <button onClick={toggleRecording} className={recording ? 'recording' : ''}>
          {recording ? '■ Stop & check pronunciation' : '● Practice aloud'}
        </button>
        <button onClick={() => setEditing(!editing)}>{editing ? 'Done editing' : 'Edit text'}</button>
      </div>
      <div className="toolbar">
        <input
          value={saveName}
          onChange={(e) => setSaveName(e.target.value)}
          placeholder="Name this reading…"
          className="name-input"
        />
        <button onClick={saveReading}>Save</button>
        {reading.id && <button onClick={deleteReading}>Delete</button>}
        <select value="" onChange={(e) => e.target.value && openReading(e.target.value)}>
          <option value="">Open saved…</option>
          {readings.map((r) => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
      </div>
      {error && <p className="error">{error}</p>}
      {bankMsg && <p className="ok">{bankMsg}</p>}
      {busy && <p className="muted">Working…</p>}

      {editing ? (
        <textarea className="editor" value={text} onChange={(e) => setText(e.target.value)} rows={14} />
      ) : (
        <div className="reading-text">
          {tokens.map((tok, i) => {
            if (/^\s+$/.test(tok)) return <span key={i}>{tok}</span>;
            wordIndex += 1;
            const idx = wordIndex;
            const st = status?.[idx];
            const cls = st === 'correct' ? 'w-correct' : st === 'needs-practice' ? 'w-needs' : st === 'missed' ? 'w-missed' : '';
            return (
              <span
                key={i}
                className={`word ${cls}`}
                title="Click: hear it · Press & hold: add to word bank / hear correct pronunciation"
                onPointerDown={() => onWordPointerDown(tok)}
                onPointerUp={onWordPointerUp}
                onPointerLeave={onWordPointerUp}
                onClick={() => onWordClick(tok)}
              >
                {tok}
              </span>
            );
          })}
        </div>
      )}
      <p className="muted small">
        Click a word to hear it. Press and hold a word to add it to your word bank (or hear the correct pronunciation
        after a practice run — red words need practice, grey words were missed).
      </p>
    </div>
  );
}

export const Route = createFileRoute('/reading')({ component: Reading });
