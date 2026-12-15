# Mengaktifkan Jumlah lawatan i4uManage

Kaunter di bawah navbar halaman utama menggunakan baki awal **1,589**. Jika jumlah terdahulu lebih tinggi, kaunter meneruskan jumlah tersebut. Kiraan pengguna unik dan akses dokumen yang lama kekal berasingan.

## Jika kaunter sudah aktif

Gantikan kandungan fail `i4umanage-visits.gs` dalam projek Apps Script sedia ada dengan [versi terkini](../scripts/i4umanage-visits.gs). Simpan dan ikut langkah 5 di bawah. URL kekal sama dan perubahan baki awal ini sahaja tidak memerlukan penerbitan semula Vercel.

Semak bacaan API sebelum membuka portal. Jika rekod asal di bawah 1,589, bacaan awal ialah 1,589 dan lawatan baharu seterusnya menghasilkan 1,590. Skrip menyimpan perbezaan sebagai `openingAdjustment` bersama lawatan baharu pertama. Medan `total` kekal sebagai bilangan lawatan yang direkodkan. Jangan tambah 1,589 secara manual pada Script Properties.

## Google Apps Script

1. Buka projek Apps Script yang mengendalikan `source: "metrics"` dan `source: "metric-event"` untuk URL `I4UMANAGE_GAS_URL`. Kekalkan projek RAG Sarah seperti sedia ada.
2. Di sebelah **Files**, tekan **+** dan pilih **Script**. Namakan fail `i4umanage-visits` dan tampal kandungan [i4umanage-visits.gs](../scripts/i4umanage-visits.gs). Simpan.
3. Buka `doPost(e)` yang sedia ada. Cari bahagian yang membaca JSON dan menyemak token. Letakkan kod berikut **selepas token disahkan**, sebelum semakan jenis dokumen, kategori atau laluan lain. Gunakan nama pemboleh ubah JSON yang sama dengan kod asal. Jika nama itu `data`, ganti kedua-dua `body` dengan `data`.

```js
if (body.source === 'visits') {
  return i4uVisitMetrics_(body);
}
```

4. Jika skrip mempunyai senarai sumber yang dibenarkan sebelum blok di atas, tambah `visits` dalam senarai itu. Kekalkan pengesahan token. Jangan cipta fungsi `doPost` kedua.
5. Simpan dan pilih **Deploy → Manage deployments → Edit → New version → Deploy** pada web app yang sama. Dengan URL yang kekal sama, tetapan `I4UMANAGE_GAS_URL` dan `I4UMANAGE_DOC_SECRET` sedia ada boleh terus digunakan.
6. Terbitkan fail projek web yang dikemas kini ke Vercel. Jangan salin token ke HTML atau JavaScript pelayar.

## Semakan selepas penerbitan

- Buka [bacaan kaunter](https://i4u-manage.vercel.app/api/metrics?scope=visits). Respons sepatutnya mengandungi `success: true` dan `totalVisits`. Bacaan GET ini tidak menambah angka. Jika hanya `totalUsers` kelihatan, semak versi API Vercel.
- Buka pautan portal dalam tab baharu melalui bar alamat. Lawatan akan didaftarkan apabila tab dipaparkan. Cuba refresh, buka Slaid Kursus dan kembali ke halaman utama. Tindakan ini tidak menambah lawatan dalam sesi yang sama. Buka pautan portal dari luar sekali lagi untuk mengira kunjungan semula.
- Paparan menggunakan bacaan terkini setiap 30 saat semasa tab aktif. Jika tiada bacaan yang sah, paparan menunjukkan tanda sengkang. Jika sambungan terputus selepas bacaan berjaya, angka lama kekal dengan status **Data terakhir**.
- Jika API melaporkan `Visit counter unavailable`, semak versi Apps Script, nama pemboleh ubah dalam `doPost` dan pengesahan token.

## Cara kiraan berfungsi

Kemasukan terus atau melalui pautan luar ke mana-mana enam halaman portal dikira sebagai lawatan. Navigasi dalaman dan refresh menggunakan sesi tab yang sama. Jika jarak antara keluar halaman dan pemuatan seterusnya mencapai 30 minit, kaunter menganggapnya lawatan baharu. Membaca angka secara berkala tidak menambah lawatan. Pelayar yang menyembunyikan maklumat perujuk boleh menyebabkan pautan dalaman dianggap sebagai kemasukan terus.

Jumlah disimpan dalam [Script Properties](https://developers.google.com/apps-script/reference/properties/properties-service) bernama `I4U_VISITS_V1`. Jangan padam nilai ini semasa mengemas kini aplikasi. [LockService](https://developers.google.com/apps-script/reference/lock/lock-service) menyelaras kemas kini serentak. Rekod menyimpan 128 ID lawatan rawak terkini untuk menapis penghantaran semula. Kaunter ini mengukur lawatan pelayar dan tidak mengesahkan identiti manusia.
