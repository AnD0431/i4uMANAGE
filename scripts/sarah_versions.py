"""Private version ledger for RAG builds. No filename-based guesses about replacements."""
import hashlib
import json
import re
import os
from contextlib import contextmanager
from pathlib import Path
from datetime import datetime

MAX_HISTORY = 40

@contextmanager
def index_lock(output):
    lock = Path(str(Path(output).resolve()) + '.lock')
    lock.parent.mkdir(parents=True, exist_ok=True)
    try:
        lock.mkdir(mode=0o700)
    except FileExistsError:
        raise ValueError('Binaan indeks lain sedang berjalan atau lock tertinggal. Semak proses sebelum membuang folder .lock.')
    try:
        (lock / 'owner').write_text(str(os.getpid()))
        yield
    finally:
        (lock / 'owner').unlink(missing_ok=True)
        lock.rmdir()

def checked_history(doc, previous):
    history = doc.get('versions') or [version_entry(doc, 1, previous['generatedAt'])]
    if not isinstance(history, list) or not 1 <= len(history) <= MAX_HISTORY:
        raise ValueError('Sejarah indeks terdahulu tidak sah')
    last = None
    for entry in history:
        number = entry.get('number')
        if type(number) is not int or number < 1 or (last is not None and number != last + 1):
            raise ValueError('Turutan versi indeks terdahulu tidak sah')
        last = number
        if not re.fullmatch('[a-f0-9]{64}', entry.get('revision', '')) or entry.get('status') not in {'reference', 'active', 'archived', 'replaced'}:
            raise ValueError('Metadata versi indeks terdahulu tidak sah')
        if not isinstance(entry.get('title'), str) or len(entry['title']) > 400:
            raise ValueError('Tajuk versi indeks terdahulu tidak sah')
        datetime.fromisoformat(entry['recordedAt'].replace('Z', '+00:00'))
        count = entry.get('changedUnits')
        if count is not None and (type(count) is not int or not 0 <= count <= 4000):
            raise ValueError('Bilangan perubahan versi tidak sah')
    if any(history[-1][key] != doc[key] for key in ['revision', 'title', 'status']):
        raise ValueError('Versi akhir tidak sepadan dengan dokumen terdahulu')
    return history

def version_entry(doc, number, recorded_at, changed_units=None):
    return {'number': number, 'revision': doc['revision'], 'recordedAt': recorded_at,
            'title': doc['title'], 'status': doc['status'], 'changedUnits': changed_units}

def changed_units(before, after):
    if 'chunks' not in before:
        return None
    def units(doc):
        result = {}
        for chunk in doc['chunks']:
            key = (chunk['unit'], chunk['start'], chunk['end'])
            result.setdefault(key, []).append(chunk['text'])
        return result
    old, new = units(before), units(after)
    return sum(old.get(key) != new.get(key) for key in old.keys() | new.keys())

def add_versions(documents, previous, recorded_at):
    """Only exact stable versionKey matches share a history; source titles are not IDs."""
    old = {}
    for doc in previous.get('retiredDocuments', []) + previous.get('documents', []):
        key = doc.get('versionKey') or doc['id']
        if key in old:
            raise ValueError('versionKey berulang dalam indeks terdahulu')
        checked_history(doc, previous)
        old[key] = doc
    seen = set()
    for doc in documents:
        key = doc.get('versionKey') or doc['id']
        if not isinstance(key, str) or not 1 <= len(key) <= 200 or key in seen:
            raise ValueError('versionKey kosong/berulang; hanya satu versi semasa bagi setiap dokumen')
        doc['versionKey'] = key
        seen.add(key)
        prior = old.get(key)
        if prior is None:
            doc['versions'] = [version_entry(doc, 1, recorded_at)]
            continue
        history = checked_history(prior, previous)
        same = all(prior.get(k) == doc.get(k) for k in ['revision', 'title', 'status', 'url', 'type'])
        if same:
            doc['versions'] = history
        else:
            doc['versions'] = (history + [version_entry(doc, history[-1]['number'] + 1, recorded_at, changed_units(prior, doc))])[-MAX_HISTORY:]
    return documents

def retired_documents(documents, previous):
    current = {doc['versionKey'] for doc in documents}
    retired = []
    for doc in previous.get('retiredDocuments', []) + previous.get('documents', []):
        key = doc.get('versionKey') or doc['id']
        if key not in current:
            retired.append({k: v for k, v in doc.items() if k != 'chunks'} | {'versionKey': key, 'versions': checked_history(doc, previous)})
    if len(retired) > 5000:
        raise ValueError('Terlalu banyak rekod dokumen dikeluarkan; semak arkib sebelum meneruskan')
    return retired

def archive_previous(output, previous_bytes, atomic_json):
    """Save the complete previous snapshot before replacing index.json; retries are idempotent."""
    if previous_bytes is None:
        return
    digest = hashlib.sha256(previous_bytes).hexdigest()
    archive = Path(output).parent / (Path(output).stem + '-history') / (digest + '.json')
    if archive.exists():
        if json.loads(archive.read_text()) != json.loads(previous_bytes):
            raise ValueError('Arkib versi tidak sepadan; indeks semasa tidak diganti')
        return
    atomic_json(archive, json.loads(previous_bytes))
