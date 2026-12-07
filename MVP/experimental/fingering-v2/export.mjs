import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const kinds = [['chord', '1.0', 480, 101, 106], ['arpeggio', '1.0', 144, 107, 108],
  ['interval', '0.2', 288, 109, 110]];
const workbook = '1iKdPpLzNa6Hhd05PVLBbp-dKPi9i57JB7zw9OUms8Kg';
const digest = value => createHash('sha256').update(value).digest('hex');
const serialize = value => JSON.stringify(value, null, 2) + '\n';
const location = name => new URL('./data/' + name + '.json', import.meta.url);

const files = process.argv.slice(2);
if (files.length && files.length !== 10) throw Error('Provide ten Sheets values JSON files in gid order 101–110');
const manifest = {workbook, sourceModified: '2026-12-07T10:35:08.876Z', libraries: {}};
for (const [kind, version, count, first, last] of kinds) {
  const sheets = [];
  if (files.length) {
    for (let gid = first; gid <= last; gid++) {
      const file = JSON.parse(readFileSync(files[gid - 101], 'utf8'));
      const values = Array.isArray(file) ? file : file.values;
      const headerIndex = kind === 'interval' ? 7 : 0;
      sheets.push({gid, hand: gid % 2 ? 'L' : 'R', header: values[headerIndex],
        rows: values.slice(headerIndex + 1).filter(row => row?.[0])});
    }
  }
  const bytes = files.length ? serialize({kind, version, sheets}) : readFileSync(location(kind));
  const snapshot = JSON.parse(bytes);
  const rows = snapshot.sheets.flatMap(sheet => sheet.rows);
  if (snapshot.kind !== kind || snapshot.version !== version || rows.length !== count) throw Error(kind + ' schema/count');
  for (const sheet of snapshot.sheets) {
    if (new Set(sheet.rows.map(row => row[0])).size !== sheet.rows.length) throw Error('Duplicate row ID ' + sheet.gid);
    for (const row of sheet.rows) {
      const fingers = cell => /^[1-5](?:[–-][1-5])*$/.test(cell);
      if (kind === 'chord' && (row[8] !== 'проверено' || !fingers(row[7]))) throw Error(row[0]);
      if (kind === 'arpeggio' && [8, 9, 10].some((column, i) =>
        !fingers(row[column]) || row[column].split('–').length !== [3, 7, 7][i])) throw Error(row[0]);
      if (kind === 'interval' && (Number(row[1]) < 1 || Number(row[1]) > 12 || row.slice(27,37).length !== 10)) throw Error(row[0]);
    }
  }
  manifest.libraries[kind] = {version, count, sha256: digest(bytes)};
  if (files.length) writeFileSync(location(kind), bytes);
}
if (files.length) writeFileSync(location('manifest'), serialize(manifest));
else if (serialize(manifest) !== readFileSync(location('manifest'), 'utf8')) throw Error('Snapshot manifest mismatch');
console.log(manifest.libraries);
