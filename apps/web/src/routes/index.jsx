import React from 'react';
import { Link , createFileRoute} from '@tanstack/react-router';

const MODES = [
  { to: '/scan', title: 'Scan', desc: 'Scan an image with Mistral OCR and send the text to reading mode.' },
  { to: '/reading', title: 'Reading', desc: 'Read text aloud with Voxtral 3, practice pronunciation, and save readings.' },
  { to: '/bank', title: 'Word Bank', desc: 'Collect words, grouped by category, with verb conjugations and mastery tracking.' },
  { to: '/flashcards', title: 'Flashcards', desc: 'Practice word bank words in random, category, or custom sets.' },
  { to: '/stories', title: 'Stories', desc: 'Generate a French story from your word bank and read it aloud.' },
];

export default function Index() {
  return (
    <div>
      <h1>Learn French by reading and listening</h1>
      <p className="muted">
        Scan French text, have it read aloud in a French voice, speak it back to check your pronunciation,
        build a word bank, drill it with flashcards, and generate stories from your own words.
      </p>
      <div className="card-grid">
        {MODES.map((m) => (
          <Link key={m.to} to={m.to} className="mode-card">
            <span className="mode-title">{m.title}</span>
            <span className="mode-desc">{m.desc}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

export const Route = createFileRoute('/')({ component: Index });
