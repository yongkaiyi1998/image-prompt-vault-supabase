# Synthetic Module thumbnail recovery — test fixture only

These isolated JavaScript blocks are used only by `tests/module-thumbnail-maintenance.test.mjs`.
The identifiers are synthetic. This is not an owner runbook or authorization to modify live Storage.

## Final three: synthetic test scenario

### Synthetic block 1

~~~js
var final3 = {
  remaining: Object.freeze([
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000102',
    '00000000-0000-4000-8000-000000000103'
  ]),
  completed: Object.freeze([
    '00000000-0000-4000-8000-000000000104',
    '00000000-0000-4000-8000-000000000105'
  ]),
  backups: new Map(), ready: false, started: false
};
final3.helper = await import('/src/lib/moduleThumbnailMaintenance.ts?readback=v2');
final3.client = (await import('/src/lib/supabase.ts')).requireSupabase();
final3.hash = async blob => Array.from(new Uint8Array(
  await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
), b => b.toString(16).padStart(2, '0')).join('');
final3.sameRef = (a, b) => ['id','module_id','storage_bucket','storage_path','thumbnail_path']
  .every(k => a?.[k] === b?.[k]);
final3.loadBackup = async (folder, id, blobName = id + '.blob', jsonName = id + '.json') => {
  if (![...final3.remaining, ...final3.completed].includes(id)) throw Error('ID outside scope');
  const blob = await folder.getFileHandle(blobName);
  const json = await folder.getFileHandle(jsonName);
  const text = await (await json.getFile()).text();
  const record = JSON.parse(text);
  if (record.image?.id !== id || record.backupMime !== 'image/webp' ||
      !['originalHash','currentHash','targetHash'].every(k => /^[0-9a-f]{64}$/.test(record[k])) ||
      !record.targetSize || await final3.hash(await blob.getFile()) !== record.currentHash) {
    throw Error(id + ': invalid backup metadata or bytes; stop');
  }
  final3.backups.set(id, { record, blob, json, text });
};
final3.readBackup = async id => {
  const saved = final3.backups.get(id);
  if (!saved || await (await saved.json.getFile()).text() !== saved.text) {
    throw Error(id + ': backup metadata changed or unavailable');
  }
  const bytes = await saved.blob.getFile();
  if (await final3.hash(bytes) !== saved.record.currentHash) throw Error(id + ': backup mismatch');
  return bytes;
};
final3.folder = await window.showDirectoryPicker({ mode: 'read' });
for (const id of final3.remaining) await final3.loadBackup(final3.folder, id);
console.log({ verifiedBackups: final3.backups.size, selectedFolder: final3.folder.name });
~~~

### Synthetic block 2

~~~js
final3.size = s => s ? s.width + 'x' + s.height : 'unknown';
final3.describe = (id, live) => {
  const expected = final3.backups.get(id)?.record;
  if (!expected || !live) throw Error(id + ': missing backup or inspection');
  const row = {
    id, observedStatus: live.status, reason: live.reason ?? '',
    dimensions: final3.size(live.currentSize),
    originalUnchanged: live.originalHash === expected.originalHash,
    referencesUnchanged: final3.sameRef(live.image, expected.image),
    oldHashMatched: live.currentHash === expected.currentHash,
    expectedHashMatched: live.currentHash === expected.targetHash,
    dimensionsMatched: live.currentSize?.width === expected.targetSize.width &&
      live.currentSize?.height === expected.targetSize.height,
    mimeMatched: live.currentMime === 'image/webp'
  };
  row.verified = row.originalUnchanged && row.referencesUnchanged &&
    row.expectedHashMatched && row.dimensionsMatched && row.mimeMatched;
  return row;
};
final3.audit = async ids => {
  if (!ids.length || new Set(ids).size !== ids.length ||
      ids.some(id => ![...final3.remaining, ...final3.completed].includes(id))) {
    throw Error('Read-only audit IDs outside scope');
  }
  const plan = await final3.helper.planModuleThumbnails(final3.client, { ids });
  return ids.map(id => final3.describe(id, plan.results.find(r => r.image.id === id)));
};
~~~

### Synthetic block 3

~~~js
final3.ready = false;
final3.plan = await final3.helper.planModuleThumbnails(final3.client, { ids: final3.remaining });
console.table(final3.remaining.map(id => final3.describe(id,
  final3.plan.results.find(r => r.image.id === id))));
for (const id of final3.remaining) {
  const live = final3.plan.results.find(r => r.image.id === id);
  const saved = final3.backups.get(id).record;
  await final3.readBackup(id);
  if (!live || live.status !== 'replace' || !final3.sameRef(live.image, saved.image) ||
      ['originalHash','currentHash','targetHash'].some(k => live[k] !== saved[k]) ||
      live.currentMime !== saved.backupMime) {
    throw Error(id + ': not the expected old state; stop, inspect read-only and review');
  }
}
if (final3.plan.results.length !== 3) throw Error('Wrong candidate count');
final3.backup = async ({ check, previous }) => {
  if (!final3.ready || !final3.remaining.includes(check.image.id)) throw Error('Write outside scope');
  const saved = final3.backups.get(check.image.id).record;
  if (!final3.sameRef(check.image, saved.image) ||
      ['originalHash','currentHash','targetHash'].some(k => check[k] !== saved[k]) ||
      await final3.hash(previous) !== saved.currentHash) throw Error('Backup/source mismatch');
  for (const id of final3.remaining) await final3.readBackup(id);
  return final3.readBackup(check.image.id);
};
final3.ready = true;
console.table(final3.plan.results.map(r => ({ id: r.image.id,
  bucket: r.image.storage_bucket, targetPath: r.image.thumbnail_path,
  current: final3.size(r.currentSize), target: final3.size(r.targetSize) })));
console.log({ readyForOwnerReview: true, replacementCount: 3 });
~~~

### Synthetic block 4

~~~js
if (!final3.ready || final3.started) throw Error('Not ready or already started; stop');
final3.started = true;
final3.outcomes = final3.remaining.map(id => ({ id, status: 'not-attempted' }));
for (const row of final3.outcomes) {
  final3.lastId = row.id;
  try {
    const result = await final3.helper.applyModuleThumbnailPlan(
      final3.client, final3.plan, [row.id], final3.backup
    );
    Object.assign(row, result[0] ?? { status: 'unconfirmed', reason: 'Missing outcome' });
  } catch {
    row.status = 'unconfirmed'; row.reason = 'No confirmed outcome; inspect read-only';
  }
  if (!['replaced','skipped','unconfirmed'].includes(row.status)) break;
  try { Object.assign(row, (await final3.audit([row.id]))[0]); }
  catch { row.verified = false; row.inspectionReason = 'Read-only inspection unavailable'; }
  if (row.status === 'unconfirmed' || !row.verified) break;
}
final3.ready = false;
console.table(final3.outcomes);
copy(JSON.stringify(final3.outcomes, null, 2));
~~~

### Synthetic block 5

~~~js
console.table(await final3.audit([final3.lastId]));
~~~

### Synthetic block 6

~~~js
console.table(await final3.audit(final3.remaining));
~~~

### Synthetic block 7

~~~js
await final3.loadBackup(final3.folder, final3.completed[1]);
final3.firstFolder = await window.showDirectoryPicker({ mode: 'read' });
await final3.loadBackup(final3.firstFolder, final3.completed[0], 'before.blob', 'metadata.json');
var finalFiveReport = await final3.audit([...final3.completed, ...final3.remaining]);
console.table(finalFiveReport);
copy(JSON.stringify(finalFiveReport, null, 2));
~~~
