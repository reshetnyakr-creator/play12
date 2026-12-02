(function (global) {
  'use strict';

  function analyze(pitches, range) {
    if (!range || !pitches.length) return null;
    const {min, max} = range;
    let low = Infinity, high = -Infinity, available = 0;
    for (const pitch of pitches) {
      low = Math.min(low, pitch);
      high = Math.max(high, pitch);
      if (pitch >= min && pitch <= max) available++;
    }
    const first = Math.ceil((min - low) / 12);
    const last = Math.floor((max - high) / 12);
    const octaves = first > last ? null : Math.max(first, Math.min(0, last));
    return {low, high, available, unavailable: pitches.length - available, octaves};
  }

  function performanceScore(original, choice, delta) {
    if (!choice) return original;
    const score = structuredClone(original);
    const {min, max} = choice.range;
    for (const part of score.score.parts) {
      for (const measure of part.measures) {
        measure.events = measure.events.filter(event => {
          if (event.kind !== 'note' || !Number.isInteger(event.pitch?.midi)) return true;
          const physical = event.pitch.midi + delta;
          const outside = physical < min || physical > max;
          if (choice.mode === 'exclude' && outside) return false;
          if (choice.mode === 'octave') {
            event.pitch.midi += 12 * choice.octaves;
            if (Number.isInteger(event.pitch.octave)) event.pitch.octave += choice.octaves;
          }
          if (choice.mode === 'auto' && outside) {
            event.method.finger = null;
            event.method.fingering_source = null;
          }
          return true;
        });
      }
    }
    return score;
  }

  function verifyFingering(score, editor, document, delta) {
    const notes = editor.events(score);
    const byId = new Map(notes.map(note => [note.id,note]));
    const contacts = editor.contacts(score).contacts.map(contact => ({...contact,key:contact.key+delta}));
    const assignments = Object.fromEntries(contacts.map(contact => [contact.id,byId.get(contact.id)?.method.finger]));
    const {conflicts} = editor.validate(contacts,assignments,{
      profile:document.run?.profile,
      locks:document.manual,
      source:document.mode,
      rounds:score.editor?.fermataTimeline?.rounds ?? score.editor?.rounds
    });
    const contactIds = new Map(contacts.map(contact => [contact.id,contact.ids]));
    for (const conflict of conflicts) {
      for (const id of conflict.ids.flatMap(id => contactIds.get(id) ?? [id])) {
        const note = byId.get(id);
        if (!note) continue;
        note.method.finger = null;
        note.method.fingering_source = null;
      }
    }
  }

  const api = {analyze, performanceScore, verifyFingering};
  global.Play12RangeAdaptation = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
