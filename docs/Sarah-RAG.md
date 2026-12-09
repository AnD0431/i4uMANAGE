# Knowledge Base Sarah: carian isi dokumen

Kod menyokong empat kategori: **AKD, Punca Kuasa, slaid kursus dan kertas kerja**. Ia mencari petikan teks, memberikan petikan itu kepada Gemini, kemudian memaparkan rujukan `[R1]` berserta halaman/slaid dalam jawapan. Paparan perkataan demi perkataan dan kedudukan bacaan dikekalkan.

**Status pemasangan:** integrasi kod dan pengindeks tersedia. RAG produksi hanya aktif selepas stor indeks dan pemboleh ubah Vercel disediakan. Jika belum dikonfigurasi, Sarah menggunakan laluan sedia ada. Dua fail tempatan sudah diuji; ini tidak bermaksud seluruh Google Drive atau semua portal Punca Kuasa sudah diindeks.

## Cara kod berfungsi

```text
PDF / PPTX / DOCX / TXT / MD
    → build-sarah-rag.py (ekstrak mengikut halaman/slaid/bahagian)
    → petikan maksimum 1,800 aksara + pertindihan 180 aksara
    → index.json persendirian di Google Drive
    → Apps Script dengan token rahsia
    → /api/gemini → cari petikan → Gemini → jawapan + rujukan
```

`lib/sarah-rag.js` menggunakan carian **BM25**, padanan tajuk dan normalisasi typo/bahasa sedia ada. Ini RAG berasaskan teks; belum menggunakan embedding/vector database. Parafrasa yang langsung tidak berkongsi istilah dengan dokumen mungkin tidak ditemui. Jangan mendakwa Sarah memahami semua loghat atau semua maksud secara sempurna.

Contoh integrasi di `api/gemini.js`:

```js
const ragResult = await retrieveSarahKnowledge(
    ragQuery(clientPayload.contents, latestUserMessage),
    { types: ragTypes(latestUserMessage) }
);
let payload = appendRagContext(
    appendSystemInstruction({ ...clientPayload }, governmentSources.getLanguageInstruction()),
    ragResult
);
// Selepas Gemini menjawab:
attachRagSources(data, ragResult);
```

`retrieveSarahKnowledge()` mencari maksimum lapan petikan daripada empat dokumen, dengan jumlah teks maksimum 12,000 aksara. `appendRagContext()` memasukkan petikan sebagai data rujukan, berasingan daripada arahan sistem. `attachRagSources()` hanya menghantar metadata bagi ID yang benar-benar diambil dan dipetik dalam jawapan; ia tidak mengesahkan secara automatik setiap dakwaan AI.

`js/scripts.js → appendSarahRagSources()` memaparkan tajuk dan lokasi rujukan yang boleh dibuka. Nombor halaman ialah halaman fizikal PDF; DOCX menggunakan nombor bahagian kerana kedudukan halaman berubah mengikut aplikasi. Kad rujukan tidak memberi lencana “dasar semasa disahkan”.

## 1. Bina indeks

Gunakan Python 3.9+ dan pasang kebergantungan di luar folder website:

```sh
python3 -m venv "$HOME/Documents/i4umanage-rag-tools"
"$HOME/Documents/i4umanage-rag-tools/bin/pip" install -r scripts/requirements-rag.txt
mkdir -p "$HOME/Documents/i4umanage-rag-private"
```

Buat `manifest.json` dalam folder persendirian itu. Contoh berikut ialah **templat**: ganti laluan dan URL dengan dokumen sebenar. Jangan gunakan pautan halaman utama portal sebagai kandungan pekeliling.

```json
{
  "documents": [
    {
      "id": "punca-kuasa:rujukan-sebenar",
      "type": "punca-kuasa",
      "title": "Tajuk dokumen rasmi sebenar",
      "path": "/laluan/ke/dokumen-sebenar.pdf",
      "url": "https://www.moh.gov.my/laluan-dokumen-sebenar.pdf",
      "audience": "public",
      "status": "reference",
      "updatedAt": "2026-10-17"
    }
  ]
}
```

Jenis yang diterima: `akd`, `punca-kuasa`, `slide-kursus`, `kertas-kerja`. `path` boleh relatif kepada manifest. Untuk muat turun, ganti `path` dengan `downloadUrl` dan tambah `filename` jika URL tidak menyatakan format; jalankan dengan `--fetch`. Muat turun hanya menerima domain rasmi `.gov.my` dan Google Drive. Fail memerlukan akses sah; halaman log masuk bukan dokumen.

Jalankan dari folder website:

```sh
"$HOME/Documents/i4umanage-rag-tools/bin/python" scripts/build-sarah-rag.py \
  --manifest "$HOME/Documents/i4umanage-rag-private/manifest.json" \
  --output "$HOME/Documents/i4umanage-rag-private/index.json"
```

Untuk mengambil **semua AKD, slaid dan kertas kerja** dalam katalog Apps Script sedia ada, tetapkan `I4UMANAGE_GAS_URL` dan `I4UMANAGE_DOC_SECRET` dalam persekitaran terminal, kemudian tambah `--sync-catalog`. Jangan letak rahsia dalam kod, Git atau mesej chat. Manifest boleh mempunyai `"documents": []` jika tiada sumber tambahan. Pengindeks membaca AKD dan semua lapan kategori bagi slaid/kertas kerja; rekod manifest dengan ID `jenis:Drive-ID` yang sama boleh menyediakan salinan tempatan bagi fail Drive yang memerlukan log masuk.

**Punca Kuasa:** halaman sekarang menyenaraikan portal MyPPSM, Perbendaharaan dan KKM. Portal itu bukan satu fail dokumen. Masukkan pekeliling/dokumen rasmi yang diperlukan ke manifest, termasuk salinan fail tempatan jika portal menyekat muat turun automatik. Carian Google rasmi sedia ada masih digunakan untuk soalan dasar semasa. Pengindeks tidak merayap seluruh portal secara automatik.

Jika PDF/slaid tiada teks, binaan berhenti dan meminta semakan/OCR. Gambar, rajah dan nota pembentang tidak dibaca oleh pengekstrak PPTX ini. Jadual kompleks memerlukan semakan hasil ekstrak. Format `.ppt`, `.doc` atau fail Google asli perlu dieksport ke format yang disokong. Satu kegagalan menghentikan penerbitan snapshot baharu supaya koleksi tidak menjadi separa secara senyap.

## 2. Sambungkan stor persendirian

1. Muat naik `index.json` ke Google Drive pentadbir. Kekalkan fail itu **Restricted**. Catat ID fail.
2. Buat projek Apps Script berasingan dan salin `scripts/sarah-rag-store.gs`. Jangan gantikan `doPost` pada API dokumen lama.
3. Dalam **Project Settings → Script Properties**, tambah `SARAH_RAG_FILE_ID` dan `SARAH_RAG_TOKEN`. Jana token rawak sekurang-kurangnya 32 aksara, contohnya `python3 -c 'import secrets; print(secrets.token_urlsafe(32))'`.
4. Deploy sebagai **Web app**, execute as pemilik fail. Endpoint perlu boleh dicapai server Vercel tanpa log masuk interaktif; `doPost` tetap memerlukan token yang betul sebelum membaca Drive. Jika dasar organisasi tidak membenarkan web app ini, jangan ubah dasar organisasi; gunakan stor dalaman yang diluluskan dan sesuaikan adapter server.
5. Tetapkan pemboleh ubah **server** dalam Vercel: `SARAH_RAG_INDEX_URL` = URL deployment `/exec`, `SARAH_RAG_TOKEN` = token yang sama. Kekalkan `GEMINI_API_KEY` dan konfigurasi dokumen sedia ada.
6. Redeploy website. Jangan masukkan token atau JSON indeks ke HTML/JavaScript browser.

Adapter ini hanya membaca indeks; tiada endpoint awam untuk menulis atau mencetuskan pengindeksan. Hanya dokumen yang dibenarkan untuk pengguna chatbot awam boleh mempunyai `audience: "public"`. Token melindungi stor indeks; ia **bukan** kawalan akses pengguna untuk dokumen dalaman.

## Kemas kini dan had

- Bina semula snapshot selepas tambah, ubah atau padam dokumen; muat naik versi baharu dan tukar `SARAH_RAG_FILE_ID` jika ID berubah. Padam rekod manifest yang tidak lagi digunakan. ID, hash kandungan dan lokasi petikan disimpan untuk menjejak versi.
- Status `archived` atau `replaced` dikecualikan daripada jawapan semasa. `reference` ialah lalai; `active` ialah metadata pentadbir, bukan semakan undang-undang automatik.
- Cache lima minit bagi setiap instance Vercel; permintaan serentak berkongsi satu muat turun pada instance itu. Selepas TTL, dokumen yang dibuang akan hilang daripada carian. Ini bukan cache/limiter global merentas semua instance.
- Stor indeks diberi empat saat, maksimum 8 MB / 5,000 dokumen / 15,000 petikan. Snapshot lebih 30 hari tidak digunakan. Jika melebihi had, pindahkan carian ke stor khusus; jangan menaikkan had tanpa mengukur memori dan masa proses.
- Jika stor gagal, tidak guna snapshot tamat tempoh secara senyap. Sarah diberitahu bahawa koleksi tidak tersedia, dan UI memaparkan status tersebut. Laluan rujukan lain masih tersedia. Kegagalan/kuota Gemini atau Google Apps Script masih boleh berlaku.
- Tiada jadual sync automatik dipasang. Jalankan semula pengindeks apabila kandungan berubah dan sekurang-kurangnya sebelum snapshot berumur 30 hari.

## Ujian

```sh
node --test tests/*.test.mjs
"$HOME/Documents/i4umanage-rag-tools/bin/python" -m unittest discover -s tests -p 'test_sarah_rag_ingest.py'
```

Selepas deploy, cuba soalan berdasarkan tajuk sebenar koleksi:

- “Dalam AKD [tajuk], apa tanggungjawab pegawai? Beri halaman rujukan.”
- “Terangkan keselamatan dokumen rahsia rasmi daripada slaid kursus.”
- “Apakah objektif dalam kertas kerja Kursus Design Thinking?”
- “Apakah punca kuasa [nombor pekeliling]? Adakah masih berkuat kuasa?”
- “Berapakah elaun lawatan ke planet Marikh?” — jangan reka jawapan atau rujukan koleksi.

Dalam respons `/api/gemini`, `i4uRag.status` perlu `ready`; `sources` mengandungi rujukan yang dipetik. `ready` sahaja tidak bermaksud jawapan disokong jika `retrievedCount`/`sources` kosong. Ujian tempatan menggunakan model palsu untuk memeriksa aliran kod; ketepatan jawapan model sebenar perlu diuji selepas konfigurasi produksi.

Dokumentasi: [pypdf: batasan ekstrak teks](https://pypdf.readthedocs.io/en/stable/user/extract-text.html), [Apps Script Web Apps](https://developers.google.com/apps-script/guides/web), [Content Service dan redirect](https://developers.google.com/apps-script/guides/content), [Vercel environment variables](https://vercel.com/docs/environment-variables).

## Pembaikan AKD langsung — 3 November 2026

Indeks automatik `/api/akd-index` dan snapshot `index.json` RAG ialah **dua stor berasingan**. Status RAG `ready` tidak membuktikan fail AKD yang baru dimuat naik sudah ada di snapshot itu. Sebelum pembaikan, selector terus melangkau indeks AKD apabila RAG dikonfigurasi; permintaan `senaraikan semua AKD` pula dihantar ke model.

Laluan AKD kini menggunakan `lib/sarah-akd-live.js`:

- Senarai AKD diambil daripada katalog Apps Script `source: akd`, tanpa model, PDF atau snapshot RAG. Arahan senarai dalam chat menggunakan Universal Smart Search dengan pagination; API Gemini turut menyokong klien lama tanpa memerlukan kunci model untuk menyenaraikan fail.
- Untuk soalan kandungan AKD, katalog semasa menentukan fail yang masih wujud. Tajuk serta metadata daripada `source: akd-index` memilih maksimum tiga fail relevan. Ringkasan indeks hanya digunakan untuk pemilihan jika `updatedAt` sama; ia bukan bukti untuk jawapan.
- PDF semasa dimuat turun dan dibekalkan kepada model. Petikan AKD daripada snapshot lama tidak dicampurkan dengan PDF semasa. Fail yang tidak dapat dibaca menghasilkan mesej khusus, bukan dakwaan kandungan sudah disemak.
- Katalog dan metadata indeks dicache 30 saat setiap instance; permintaan serentak berkongsi satu bacaan. Apabila cache luput, permintaan berikutnya membaca semula Apps Script. Ini bukan tugas latar berjadual dan bukan jaminan siap indeks dalam 30 saat. Proses indeks automatik sedia ada masih menentukan bila ringkasan metadata tersedia.
- Tidak perlu membina semula Python RAG untuk menyenaraikan atau membaca PDF AKD melalui laluan ini. Snapshot RAG bagi carian kandungan umum/koleksi lain masih perlu dikemas kini seperti di atas. Fail bukan PDF masih boleh disenaraikan, tetapi laluan bacaan langsung ini hanya menyokong PDF boleh dicapai oleh server, maksimum 8 MB setiap fail.
- Jika tajuk/topik terlalu umum atau tidak sepadan, Sarah meminta tajuk/nombor AKD; ia tidak mendakwa membaca semua fail. Dokumen terpilih sahaja dibaca.

### Selepas deploy

Deploy semua fail yang berubah bersama-sama; tiada perubahan `Code.gs`, folder Drive, token atau pemboleh ubah tambahan diperlukan bagi konfigurasi sedia ada. Halaman HTML menggunakan versi aset `akd-live2` untuk memuat kod frontend baharu.

1. Refresh laman dan tanya `senaraikan semua AKD` — senarai perlu memaparkan enam fail semasa, termasuk AKD Bil. 5 Tahun 2026 (bilangan berubah jika folder dikemas kini).
2. Tanya `Terangkan AKD Bil 5 2026 kawalan perbelanjaan` — jawapan perlu menyertakan rujukan fail baharu yang betul.
3. Selepas muat naik seterusnya, tunggu cache katalog luput dan semak semula. Jika fail tersenarai tetapi tidak boleh dibaca, semak format/saiz dan akses muat turun yang diluluskan; jangan melonggarkan akses dokumen terhad semata-mata untuk chatbot awam.

Semakan baca sahaja pada 3 November 2026: API produksi menyenaraikan enam AKD, fail baharu berstatus indeks `ready`, dan permintaan byte awal fail baharu mengesahkan tandatangan PDF. Ini tidak menguji jawapan Gemini produksi. Ujian automatik menggunakan model palsu; ujian antaramuka tempatan menggunakan salinan metadata katalog sebenar.

## Pemilihan sumber soalan — 11 November 2026

Mod AKD kini ditentukan oleh **soalan pengguna terkini yang menyebut AKD secara jelas**, bukan padanan kata kunci indeks, `akd_mode` daripada klien lama, atau ID dokumen terpilih. Soalan umum seperti `berapa hari cuti rehat tahunan yang layak untuk jawatan gred 41` menggunakan laluan semakan sumber kerajaan yang berkaitan (JPA/MyPPSM). Soalan yang meminta rujukan AKD secara jelas masih menggunakan katalog dan PDF semasa.

Browser tidak lagi memanggil selector AKD untuk setiap mesej. Endpoint selector turut mengembalikan `retrieval: not-requested` tanpa akses rangkaian bagi soalan umum, supaya klien lama tidak memaksa mod AKD. Dalam mod kerajaan umum, petikan AKD yang kebetulan sepadan dikecualikan daripada konteks jawapan. Sejarah jawapan AKD tidak menentukan skop topik baharu. Penafian biasa seperti `jangan guna AKD` juga dihormati.

Ujian regresi menggunakan ayat sebenar daripada laporan pengguna, termasuk keadaan klien menghantar flag AKD lama, ID terpilih, sejarah AKD, dan petikan RAG AKD yang sepadan. Model dan hasil carian rasmi dimock untuk menguji laluan kod; ujian ini tidak mengesahkan kadar cuti sebenar atau jawapan model produksi. Deploy backend dan keenam-enam halaman bersama aset `source-routing1`, kemudian refresh browser.

## Slang dan konteks perbualan — 26 November 2026

Maklum balas pengguna: masalah utama ialah bahasa sembang/slang. Pembaikan ini menambah padanan singkatan serta frasa kerja dalam `js/government-sources.js`, membetulkan arahan penolakan dalam `js/scripts.js`, dan menyelaraskan konteks soalan susulan antara API Gemini dan RAG.

- `claim minyak`, `claim mileage`, `claim OT`, `amik MC`, `cuti kawin` dan `time bes` dibaca sebagai petunjuk topik untuk carian, bukan bukti kelayakan atau kadar. Singkatan kabur seperti MC/OT tanpa konteks tidak ditukar secara automatik.
- `resolveConversationQuery` hanya menyambung soalan susulan pendek yang dikenal pasti (`klu kontrak plak?`, `yang tu camne?`, `gred N41`) kepada maksimum empat mesej pengguna terdahulu dalam 16 giliran terakhir. Teks panjang, lampiran baharu, penafian sumber dan topik baharu tidak mewarisi konteks secara membuta tuli. Jawapan AI terdahulu tidak digunakan untuk menentukan sumber. Mesej asal yang dihantar kepada model tidak diganti.
- `jgn guna AKD`, `x payah pakai AKD` dan penafian seumpamanya tidak mengaktifkan mod AKD. Susulan yang jelas kepada soalan AKD boleh mengekalkan sumber AKD; ini melanjutkan peraturan 11 November tanpa mengikat topik baharu kepada AKD.
- Arahan kepada model meminta satu soalan penjelasan khusus apabila maksud kabur, membenarkan balasan salam/terima kasih, dan mengutamakan maksud berbanding ejaan. Keperluan semakan sumber rasmi kekal. Tiada panggilan model tambahan hanya untuk menterjemahkan slang.

Ujian: jalankan `node --test tests/*.test.mjs`. `tests/sarah-conversation.test.mjs` menguji pemilihan agensi, penafian, kesinambungan konteks, sempadan topik, carian petikan RAG dan payload API. Model/carian rangkaian dimock; kelulusan ujian bukan skor kepuasan pengguna atau jaminan semua loghat difahami.

Selepas deploy backend dan keenam-enam halaman dengan aset `conversation2`, refresh dan cuba:

1. `sy nk claim minyak, cmne eh?` — perlu memahami tuntutan perjalanan dan menyemak sumber berkaitan.
2. `cuti rehat berapa hari?`, kemudian `klu kontrak plak?` — perlu mengekalkan topik cuti serta meminta maklumat penting yang belum ada.
3. `ringkaskan AKD Bil 5`, kemudian `cuti aku burn ke kalau tak habis?` — soalan baharu perlu menggunakan sumber cuti yang berkaitan.
4. `jgn guna AKD, rjuk JPA pasal cuti` — jangan masuk mod AKD.
5. Dalam chat baharu: `yang tu camne?` — minta penjelasan, jangan reka rujukan/topik.

Jawapan sebenar model produksi masih perlu dinilai menggunakan contoh pengguna selepas deploy. Tiada perubahan Code.gs, token, kunci API atau proses indeks diperlukan untuk pembaikan bahasa ini.

## Kawalan versi dokumen — 9 Disember 2026

Ciri ini mempunyai dua tempat simpanan yang berbeza:

- **Dokumen rujukan:** sejarah kandungan/metadata indeks RAG bagi AKD, punca kuasa, slaid dan kertas kerja. Panel **Sarah → Versi Dokumen** membaca metadata indeks dan menyemak katalog AKD langsung. Ia tidak mengubah atau memulihkan fail Google Drive.
- **Kertas kerja Generator 2.0:** sejarah draf aktif pada **pelayar dan peranti ini sahaja**, maksimum 40 versi. Ia bukan akaun pengguna atau sejarah bersama seluruh organisasi. Gunakan sandaran JSON untuk memindahkan atau menyimpan sejarah di luar pelayar.

### Menggunakan sejarah kertas kerja

1. Buka **Kertas Kerja 2.0**. Draf lama yang sah dipindahkan ke sejarah versi apabila panel dibuka.
2. Tekan **Simpan versi** selepas menyunting. Sistem turut menyimpan sebelum/selepas penjanaan dan sebelum eksport. Simpanan tanpa perubahan tidak menambah nombor versi.
3. Tekan **Sejarah versi**, pilih versi, kemudian **Bandingkan dengan draf semasa**. Perbandingan menunjukkan nilai sebelum/selepas untuk maklumat program, bajet dan huraian.
4. **Pulihkan versi dipilih** menyimpan suntingan semasa dahulu, kemudian mencipta versi baharu daripada versi yang dipilih. Sejarah tidak ditulis semula. Contohnya memulihkan v1 selepas v2 boleh menghasilkan v3 untuk suntingan belum disimpan dan v4 untuk pemulihan.
5. **Muat turun sandaran** menghasilkan JSON yang mengandungi sejarah serta draf semasa. **Import sandaran** mengesahkan format sebelum meminta penggantian sejarah pelayar. Semak bahawa sandaran lama sudah disimpan jika perlu.
6. Word mempunyai akhiran `-vN.docx`; tajuk tetingkap Cetak/PDF menyertakan versi. Nombor ini ialah versi draf, bukan nombor kelulusan dokumen.

Jika ruang simpanan penuh, simpanan disekat atau data berubah dalam tab lain, sistem tidak menganggap penulisan berjaya. Draf dalam tetingkap kekal. Had 40 versi tidak memadam versi tertua secara senyap; eksport sandaran sebelum memulakan sejarah baharu melalui **Padam simpanan peranti**. Perubahan yang belum disimpan masih boleh hilang apabila tab ditutup; gunakan **Simpan versi** atau sandaran terlebih dahulu.

### Mengaktifkan sejarah rujukan selepas deploy

Tiada perubahan token, environment variable atau `Code.gs` diperlukan. Schema indeks masih `version: 1`; medan tambahan `versionKey` dan `versions` diterima oleh adapter sedia ada. **Sejarah tidak boleh dibina semula untuk versi yang tidak pernah direkodkan.**

1. Deploy fail backend, frontend dan enam halaman yang berubah. Aset chat menggunakan versi `versions1`.
2. Kemas kini kedua-dua fail pengindeks: `scripts/build-sarah-rag.py` **dan** `scripts/sarah_versions.py`.
3. Kekalkan `index.json` terdahulu pada laluan `--output` yang sama. Jangan padamnya sebelum binaan. Jika fail itu hanya berada di Drive, muat turun salinan peribadi yang sedang digunakan ke laluan output sebelum menjalankan pengindeks.
4. Jalankan arahan binaan biasa dari folder website, contohnya:

```sh
"$HOME/Documents/i4umanage-rag-tools/bin/python" scripts/build-sarah-rag.py \
  --manifest "$HOME/Documents/i4umanage-rag-private/manifest.json" \
  --output "$HOME/Documents/i4umanage-rag-private/index.json" \
  --sync-catalog
```

`--sync-catalog` memerlukan pemboleh ubah katalog yang telah dikonfigurasi. Punca kuasa kekal melalui manifest. Jangan gunakan laluan contoh jika indeks sebenar disimpan di tempat lain.

5. Selepas binaan berjaya, kemas kini fail JSON Drive yang dirujuk oleh `SARAH_RAG_FILE_ID` dengan indeks baharu. Jika mencipta fail Drive lain, ID dalam Script Properties perlu dikemas kini kepada fail itu. Simpan fail dan folder arkib secara peribadi.
6. Tunggu cache indeks luput (sehingga lima minit), buka **Versi Dokumen** dan cari tajuk. Versi sumber dalam jawapan RAG turut mempunyai butang **Semak sejarah**. Dokumen lama tanpa metadata versi masih boleh digunakan, tetapi UI menyatakan sejarah belum direkodkan.

Pengindeks memulakan v1 bagi sumber yang baru diperhatikan, mengekalkan nombor jika isi serta metadata berkaitan tidak berubah, dan menambah nombor apabila cap jari kandungan, tajuk, status, jenis atau URL berubah. `recordedAt` ialah waktu direkodkan oleh indeks; ia bukan tarikh penerbitan/kuat kuasa. Kiraan perubahan membandingkan teks setiap halaman/slaid/bahagian, bukan penilaian kesan dasar atau perubahan imej.

Sebelum menggantikan output, salinan penuh snapshot terdahulu disimpan di folder `index-history/` bersebelahan `index.json`, dengan nama SHA-256. Arkib mengandungi **teks hasil ekstrak dan metadata**, bukan salinan binari PDF/DOCX asal; sandarkan fail asal melalui pengurusan Drive yang berkenaan. UI memaparkan maksimum 40 rekod metadata terakhir; arkib penuh tidak dipadam secara automatik. Rekod dokumen yang dikeluarkan disimpan sebagai metadata `retiredDocuments`, dan tidak dimasukkan dalam carian kandungan.

Binaan menggunakan folder lock `index.json.lock` untuk mengelakkan dua proses pengindeks menulis serentak. Lock dilepaskan selepas tamat atau kegagalan biasa. Jika proses dimatikan paksa, semak bahawa tiada proses masih berjalan sebelum membuang folder lock yang tertinggal. Kegagalan ekstrak, sejarah tidak sah atau saiz indeks melebihi had akan mengekalkan indeks semasa.

### Identiti dokumen dan skop sejarah

Secara lalai, identiti ialah ID dokumen (`akd:DriveID`, dan sebagainya). Fail baharu dengan nama hampir sama **tidak** dianggap pengganti secara automatik. Untuk mengekalkan sejarah apabila ID/URL berubah, berikan `versionKey` yang sama dalam manifest bagi dokumen pengganti; hanya satu dokumen semasa boleh mempunyai key itu. Jika `--sync-catalog` masih menyenaraikan kedua-dua fail, keluarkan versi lama daripada katalog semasa atau gunakan manifest yang diselenggara tanpa sync automatik. Jangan gabungkan dua dokumen berbeza semata-mata kerana tajuk serupa.

RAG mencari kandungan versi semasa dalam indeks sahaja dan mengabaikan status `archived`/`replaced`. API sejarah menghantar metadata, bukan keseluruhan petikan dokumen. Sejarah metadata tidak membolehkan Sarah mereka kandungan versi lama; perbandingan isi arkib rujukan dilakukan pentadbir daripada snapshot persendirian. Pemulihan melalui UI hanya tersedia untuk draf Generator 2.0.

AKD langsung masih boleh lebih baharu daripada snapshot RAG. Jika `updatedAt` tidak sepadan, panel menunjukkan **fail Drive belum dipadankan dengan indeks**, tanpa melabelkannya menggunakan cap jari/nombor versi lama. Rekod lama masih ditunjukkan sebagai sejarah indeks. Binaan indeks perlu dijalankan semula untuk merekod perubahan; perubahan yang berlaku beberapa kali antara dua binaan tidak boleh dipulihkan sebagai versi perantaraan. Ciri ini tidak memasang jadual sync baharu atau penjejakan semua semakan Drive.

### Pengesahan pembangunan

Ujian Node merangkumi sejarah tidak boleh berubah secara tidak sengaja, pemulihan tanpa kehilangan suntingan, perbandingan bajet, data rosak, had versi, konflik tab/kuota simpanan, metadata sumber RAG, AKD berubah dan API sejarah. Ujian Python membina dua versi fail TXT sebenar, menyemak arkib, binaan tanpa perubahan, ID pengganti, dokumen dikeluarkan/dimasukkan semula, sejarah rosak dan lock proses. Ujian browser menggunakan data simulasi: panel rujukan, perbandingan v1/v2, pemulihan menjadi v4, sandaran JSON dan simpanan selepas refresh pada desktop serta telefon. Tiada dokumen produksi diubah dalam ujian ini.
