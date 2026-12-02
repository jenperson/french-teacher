import React, { useCallback, useEffect, useState } from 'react';

/** Turn raw fetch/HTTP errors into something a learner can act on. */
function friendly(message) {
  if (!message) return null;
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return { title: "Can't reach the server", detail: 'Check that the API is running, then try again.' };
  }
  const m = /^(\d{3})\b\s*(.*)$/.exec(message);
  if (m) {
    const code = Number(m[1]);
    if (code === 404) return { title: "Can't reach the server", detail: `The API answered ${message}. Is the backend running?` };
    if (code >= 500) return { title: 'Something went wrong on the server', detail: message };
    return { title: 'Request failed', detail: message };
  }
  return { title: message, detail: null };
}

export function Alert({ message, onDismiss }) {
  const f = friendly(message);
  if (!f) return null;
  return (
    <div className="alert alert-error" role="alert">
      <div className="grow">
        <strong>{f.title}</strong>
        {f.detail && <div className="alert-detail">{f.detail}</div>}
      </div>
      {onDismiss && (
        <button className="btn btn-ghost btn-sm" onClick={onDismiss} aria-label="Dismiss">✕</button>
      )}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="page-header">
      <div className="grow">
        <h1>{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Empty({ icon, title, children, actions }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon" aria-hidden>{icon}</div>}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {actions && <div className="empty-actions">{actions}</div>}
    </div>
  );
}

export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'active' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ selected, onClick, children }) {
  return (
    <button type="button" className={`chip ${selected ? 'selected' : ''}`} aria-pressed={selected} onClick={onClick}>
      {selected && <span aria-hidden>✓ </span>}
      {children}
    </button>
  );
}

export function ProgressBar({ value, max, label }) {
  const pct = Math.max(0, Math.min(100, max ? (value / max) * 100 : 0));
  return (
    <div className="pbar">
      {label && (
        <div className="pbar-label">
          <span>{label}</span>
          <span>{value}/{max}</span>
        </div>
      )}
      <div className="pbar-track">
        <div className={`pbar-fill ${pct >= 100 ? 'done' : ''}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Spinner() {
  return <span className="spinner" aria-hidden />;
}

/** Small auto-dismissing toast. */
export function Toast({ message, onDone, ms = 2600 }) {
  useEffect(() => {
    if (!message) return undefined;
    const t = setTimeout(onDone, ms);
    return () => clearTimeout(t);
  }, [message, onDone, ms]);
  if (!message) return null;
  return <div className="toast" role="status">{message}</div>;
}

export function useToast() {
  const [msg, setMsg] = useState(null);
  const clear = useCallback(() => setMsg(null), []);
  return [msg, setMsg, clear];
}
