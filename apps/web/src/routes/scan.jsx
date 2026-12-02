import React, { useState } from 'react';
import { useNavigate, createFileRoute } from '@tanstack/react-router';
import { api, fileToDataUrl } from '../api.js';
import { setReading } from '../store.js';
import { Alert, PageHeader, Spinner } from '../ui.jsx';

export default function Scan() {
  const navigate = useNavigate();
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [over, setOver] = useState(false);

  function pick(f) {
    if (!f) return;
    if (!f.type.startsWith('image/')) {
      setError('Please choose an image file (JPG, PNG, HEIC…).');
      return;
    }
    setFile(f);
    setPreview(URL.createObjectURL(f));
    setText('');
    setError(null);
  }

  async function scan() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await api('/api/scan', { method: 'POST', body: { image: dataUrl } });
      setText(res.text);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function openInReading(selectMode = false) {
    setReading({ id: null, name: 'Scanned text', text, selectMode });
    navigate({ to: '/reading' });
  }

  return (
    <div>
      <PageHeader
        title="Scan a page"
        subtitle="Take or upload a photo of French text. We'll pull out the words so you can listen and read along."
      />
      <Alert message={error} onDismiss={() => setError(null)} />

      <div className={preview ? 'split' : ''}>
        <div className="stack">
          <label
            className={`dropzone ${over ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]); }}
          >
            <input type="file" accept="image/*" onChange={(e) => pick(e.target.files?.[0])} />
            {preview ? (
              <>
                <img src={preview} alt="Selected page" />
                <span className="small">Click or drop to choose a different image</span>
              </>
            ) : (
              <>
                <span style={{ fontSize: '2.2rem' }} aria-hidden>📷</span>
                <strong>Drop an image here, or click to choose one</strong>
                <span className="small">On a phone you can take a photo directly.</span>
              </>
            )}
          </label>
          {file && !text && (
            <button className="btn btn-primary btn-lg" onClick={scan} disabled={busy}>
              {busy ? <><Spinner /> Reading the page…</> : 'Extract text'}
            </button>
          )}
        </div>

        {preview && (
          <div className="card">
            <div className="card-head">
              <h2 className="grow">Extracted text</h2>
            </div>
            {text ? (
              <>
                <p className="extracted">{text}</p>
                <div className="row wrap" style={{ marginTop: 18 }}>
                  <button className="btn btn-primary" onClick={() => openInReading(false)}>Read this text →</button>
                  <button className="btn btn-secondary" onClick={() => openInReading(true)}>+ Pick words for word bank</button>
                  <button className="btn btn-ghost" onClick={scan} disabled={busy}>Scan again</button>
                </div>
              </>
            ) : (
              <p className="muted">
                {busy ? 'Working on it — this usually takes a few seconds.' : 'Press “Extract text” to read the image.'}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export const Route = createFileRoute('/scan')({ component: Scan });
