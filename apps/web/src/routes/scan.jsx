import React, { useState } from 'react';
import { useNavigate , createFileRoute} from '@tanstack/react-router';
import { api, fileToDataUrl } from '../api.js';
import { setReading } from '../store.js';

export default function Scan() {
  const navigate = useNavigate();
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  function onFile(e) {
    const f = e.target.files?.[0];
    if (!f) return;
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

  return (
    <div>
      <h1>Scan mode</h1>
      <p className="muted">Upload a photo of French text. Mistral OCR extracts it and you can send it straight to reading mode.</p>
      <div className="row">
        <input type="file" accept="image/*" onChange={onFile} />
        <button onClick={scan} disabled={!file || busy}>
          {busy ? 'Scanning…' : 'Scan with OCR'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {preview && <img src={preview} alt="preview" className="preview" />}
      {text && (
        <div className="panel">
          <h2>Extracted text</h2>
          <p className="extracted">{text}</p>
          <button onClick={() => { setReading({ id: null, name: 'Scanned text', text }); navigate({ to: '/reading' }); }}>
            Open in reading mode →
          </button>
        </div>
      )}
    </div>
  );
}

export const Route = createFileRoute('/scan')({ component: Scan });
