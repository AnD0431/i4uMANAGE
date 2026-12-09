import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'build-sarah-rag.py'
sys.path.insert(0, str(SCRIPT.parent))
from sarah_versions import add_versions, retired_documents, index_lock

class VersionTests(unittest.TestCase):
    def test_parallel_build_is_rejected_and_lock_is_released_on_failure(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / 'index.json'
            with self.assertRaisesRegex(RuntimeError, 'fixture'):
                with index_lock(output):
                    with self.assertRaises(ValueError):
                        with index_lock(output):pass
                    raise RuntimeError('fixture')
            self.assertFalse(Path(str(output) + '.lock').exists())
            with index_lock(output):pass

    def record(self, text='Asal', source_id='doc-1'):
        return {'id': source_id, 'type': 'akd', 'title': 'Dokumen', 'url': 'https://example.gov.my/doc.pdf',
                'revision': ('a' if text == 'Asal' else 'b') * 64, 'status': 'reference',
                'chunks': [{'unit': 'page', 'start': 1, 'end': 1, 'text': text}]}

    def test_stable_identity_changed_text_and_explicit_replacement(self):
        first = add_versions([self.record()], {}, '2026-12-09T00:00:00Z')
        previous = {'documents': first, 'generatedAt': '2026-12-09T00:00:00Z'}
        same = add_versions([self.record()], previous, '2026-12-10T00:00:00Z')
        self.assertEqual(len(same[0]['versions']), 1)
        changed = self.record('Baharu', 'new-drive-id');changed['versionKey'] = 'doc-1'
        second = add_versions([changed], previous, '2026-12-10T00:00:00Z')
        self.assertEqual(second[0]['versions'][-1]['number'], 2)
        self.assertEqual(second[0]['versions'][-1]['changedUnits'], 1)
        self.assertEqual(len(first[0]['versions']), 1)
        unlinked = add_versions([self.record('Baharu', 'other-id')], previous, '2026-12-10T00:00:00Z')
        self.assertEqual(unlinked[0]['versions'][-1]['number'], 1)

    def test_removed_and_readded_document_keeps_history(self):
        first = add_versions([self.record()], {}, '2026-12-09T00:00:00Z')
        previous = {'documents': first, 'generatedAt': '2026-12-09T00:00:00Z'}
        retired = retired_documents([], previous)
        self.assertNotIn('chunks', retired[0])
        again = add_versions([self.record('Baharu')], {'documents': [], 'retiredDocuments': retired}, '2026-12-10T00:00:00Z')
        self.assertEqual(again[0]['versions'][-1]['number'], 2)
        self.assertIsNone(again[0]['versions'][-1]['changedUnits'])

    def test_build_archives_old_snapshot_before_replacing_and_noop_keeps_version(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary);source = folder / 'source.txt';source.write_text('Isi versi pertama inventori aset.')
            manifest = folder / 'manifest.json';output = folder / 'index.json'
            manifest.write_text(json.dumps({'documents': [{'id': 'akd:abc', 'type': 'akd', 'title': 'Arahan', 'audience': 'public', 'url': 'https://example.gov.my/a', 'path': 'source.txt'}]}))
            command = [sys.executable, str(SCRIPT), '--manifest', str(manifest), '--output', str(output)]
            def build():
                run = subprocess.run(command, capture_output=True, text=True)
                self.assertEqual(run.returncode, 0, run.stderr)
                return json.loads(output.read_text())
            first = build();same = build()
            self.assertEqual(same['documents'][0]['versions'][-1]['number'], 1)
            source.write_text('Isi versi kedua inventori aset berubah.')
            second = build();self.assertEqual(second['documents'][0]['versions'][-1]['number'], 2)
            archived = list((folder / 'index-history').glob('*.json'))
            self.assertTrue(any(json.loads(p.read_text()) == first for p in archived))
            self.assertTrue(all(p.stat().st_mode & 0o777 == 0o600 for p in archived))
            good = output.read_bytes();source.unlink()
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
            self.assertEqual(output.read_bytes(), good)

    def test_duplicate_logical_identity_is_rejected(self):
        a, b = self.record(), self.record(source_id='other');b['versionKey'] = a['id']
        with self.assertRaises(ValueError):add_versions([a, b], {}, '2026-12-09T00:00:00Z')

    def test_corrupt_version_history_stops_build_and_long_history_keeps_sequence(self):
        docs = add_versions([self.record()], {}, '2026-12-09T00:00:00Z')
        for number in range(2, 45):
            changed = self.record();changed['title'] = f'Versi {number}'
            docs = add_versions([changed], {'documents': docs}, '2026-12-09T00:00:00Z')
        self.assertEqual(docs[0]['versions'][-1]['number'], 44)
        self.assertEqual(len(docs[0]['versions']), 40)
        docs[0]['versions'][-1]['title'] = 'Rosak'
        with self.assertRaises(ValueError):add_versions([self.record()], {'documents': docs}, '2026-12-09T00:00:00Z')

if __name__ == '__main__': unittest.main()
