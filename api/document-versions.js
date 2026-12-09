import {retrieveSarahReferenceVersions} from '../lib/sarah-rag.js';
import {akdLibrary} from '../lib/sarah-akd-live.js';
import {mergeLiveVersions} from '../lib/sarah-reference-versions.js';

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') return res.status(405).json({error: 'Method not allowed'});
    const query = req.query?.q ?? '';
    if (typeof query !== 'string' || query.length > 200) return res.status(400).json({error: 'Kata kunci maksimum 200 aksara.'});
    const [index, live] = await Promise.all([retrieveSarahReferenceVersions(''), akdLibrary.catalog()]);
    if (index.status !== 'ready' && live.status !== 'ready') return res.status(503).json({error: 'Rekod versi belum dapat dicapai. Cuba semula atau semak konfigurasi indeks.'});
    const text = query.toLocaleLowerCase().trim();
    const documents = mergeLiveVersions(index.passages || [], live).filter(d => !text ||
        d.documentId.toLocaleLowerCase() === text || `${d.title} ${d.type} ${d.versionKey || ''}`.toLocaleLowerCase().includes(text));
    return res.status(200).json({status: index.status === 'ready' ? 'ready' : 'partial', indexedAt: index.generatedAt || null,
        total: documents.length, documents: documents.slice(0, 50), liveStatus: live.status});
}
