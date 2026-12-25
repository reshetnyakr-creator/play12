export function activity(notes) {
  const heat = {};
  for (const n of notes) heat[n.key] = (heat[n.key] ?? 0) + 1;
  return heat;
}
