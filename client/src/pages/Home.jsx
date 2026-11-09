import React from 'react';

const MODES = [
  { id: 'scan', title: 'Scan', desc: 'Scan an image with Mistral OCR and send the text to reading mode.' },
  { id: 'reading', title: 'Reading', desc: 'Read text aloud with Voxtral 3, practice pronunciation, and save readings.' },
  { id: 'bank', title: 'Word Bank', desc: 'Collect words, grouped by category, with verb conjugations and mastery tracking.' },
  { id: 'flashcards', title: 'Flashcards', desc: 'Practice word bank words in random, category, or custom sets.' },
  { id: 'stories', title: 'Stories', desc: 'Generate a French story from your word bank and read it aloud.' },
];

export default function Home({ go }) {
  return (
    <div>
      <h1>Learn French by reading and listening</h1>
      <p className="muted">
        Scan French text, have it read aloud in a French voice, speak it back to check your pronunciation,
        build a word bank, drill it with flashcards, and generate stories from your own words.
      </p>
      <div className="card-grid">
        {MODES.map((m) => (
          <button key={m.id} className="mode-card" onClick={() => go(m.id)}>
            <span className="mode-title">{m.title}</span>
            <span className="mode-desc">{m.desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
