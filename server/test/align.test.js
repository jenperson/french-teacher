import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignTranscript, tokenizeWords } from '../src/align.js';

test('tokenizeWords indexes words and normalizes', () => {
  const words = tokenizeWords("Bonjour, le monde!");
  assert.equal(words.length, 3);
  assert.equal(words[0].normalized, 'bonjour');
  assert.equal(words[2].raw, 'monde');
});

test('perfect transcript marks every word correct', () => {
  const expected = "Le chat dort sur le tapis.";
  const result = alignTranscript(expected, "Le chat dort sur le tapis.");
  assert.equal(result.length, 6);
  assert.ok(result.every((w) => w.status === 'correct'));
});

test('mispronounced word is flagged needs-practice', () => {
  const expected = "Bonjour, comment allez-vous?";
  const result = alignTranscript(expected, "Bonjour, comment allez-vous?"); // sanity
  assert.ok(result.every((w) => w.status === 'correct'));
  const bad = alignTranscript(expected, "Bonjour komman talez vou");
  const flagged = bad.filter((w) => w.status !== 'correct');
  assert.ok(flagged.length >= 1);
  assert.ok(bad.every((w) => ['correct', 'needs-practice', 'missed'].includes(w.status)));
});

test('missing words are marked missed', () => {
  const result = alignTranscript("Le chat noir dort bien", "le chat dort");
  const missed = result.filter((w) => w.status === 'missed');
  assert.ok(missed.length >= 1);
});
