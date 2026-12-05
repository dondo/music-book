// Sharing a piece together with its annotations: one ".mbook" file (XML text) holding the original file (base64) and the annotation
// record (JSON), so another library, or a bug report, gets exactly the music and markings on this one.
(function () {
'use strict';
const EXT = '.mbook', VERSION = 1;

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const isShared = f => !!f && (f.name || '').toLowerCase().endsWith(EXT);
const base64Of = blob => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).slice(String(r.result).indexOf(',') + 1));
  r.onerror = () => no(r.error);
  r.readAsDataURL(blob);
});
const fileName = (title, ext) => (String(title).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'music') + ext;

// -> { blob, name } for a library piece
async function exportPiece(piece) {
  const file = await MB.getFile(piece.fileId || piece.id);
  if (!file) throw new Error('the music file is missing');
  const ann = await MB.getAnnotations(piece.fileId || piece.id);
  const data = await base64Of(file);
  const name = fileName(piece.title, file.type === 'application/pdf' || !file.type ? '.pdf' : '');
  const head = `<?xml version="1.0" encoding="UTF-8"?>\n<musicbook version="${VERSION}" app="${esc(typeof APP_VERSION !== 'undefined' ? APP_VERSION : '')}" exported="${new Date().toISOString()}">\n` +
    `<piece title="${esc(piece.title)}" reader="${esc(piece.readerId || '')}" pages="${piece.pageCount || 0}" hash="${esc(piece.hash || '')}"/>\n` +
    `<annotations format="json">${esc(JSON.stringify(ann || null))}</annotations>\n` +
    `<file name="${esc(name)}" type="${esc(file.type || 'application/pdf')}" size="${file.size}" encoding="base64">`;
  return { blob: new Blob([head, data, '</file>\n</musicbook>\n'], { type: 'application/xml' }), name: fileName(piece.title, EXT) };
}

// -> { title, file (a File of the original music), annotations (or null) }
async function readShared(f) {
  const doc = new DOMParser().parseFromString(await f.text(), 'application/xml');
  const root = doc.documentElement;
  if (doc.querySelector('parsererror') || root.nodeName !== 'musicbook') throw new Error('not a Music Book share file');
  if (Number(root.getAttribute('version')) > VERSION) throw new Error('made by a newer version of Music Book');
  const el = doc.querySelector('file'), pc = doc.querySelector('piece');
  if (!el) throw new Error('no music inside');
  const bin = atob(el.textContent.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const music = new File([bytes], el.getAttribute('name') || 'music.pdf', { type: el.getAttribute('type') || 'application/pdf' });
  const an = doc.querySelector('annotations');
  let annotations = null;
  try { annotations = an ? JSON.parse(an.textContent) : null; } catch { throw new Error('the annotations are damaged'); }
  return { title: pc?.getAttribute('title') || music.name.replace(/\.[^.]+$/, ''), file: music, annotations };
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

MB.share = { EXT, isShared, exportPiece, readShared, download };
})();
