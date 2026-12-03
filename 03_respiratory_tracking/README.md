# Napas — pelacak respirasi berbasis webcam

Aplikasi web statis untuk membandingkan pelacakan gerakan bahu klasik dan landmark pose. Video diproses di browser; tidak ada unggah atau penyimpanan rekaman.

## URL aplikasi



URL tersebut aktif setelah GitHub Pages diaktifkan untuk repository ini. Di GitHub, buka **Settings → Pages**, pilih branch `main` dan folder `/(root)`, lalu simpan. Aplikasi tidak memerlukan proses build.

## Cara pakai

1. Buka URL di atas lewat HTTPS (atau jalankan secara lokal melalui server localhost). Beri izin kamera saat browser memintanya.
2. Duduk tegak, posisikan kamera setinggi bahu dengan jarak sekitar 1–2 meter, dan pastikan bahu terlihat.
3. Pilih **Klasik · block matching**, lalu tekan **Scan bahu otomatis**. Aplikasi mendeteksi wajah (bukan pose) untuk memperkirakan ROI di bawah wajah. Periksa kotak hijau dan tekan **Sesuaikan ROI** jika posisinya kurang tepat; cara manual tetap tersedia jika wajah tidak terdeteksi.
4. Pilih **Pose · MediaPipe** untuk mencoba landmark bahu otomatis. Metode ini memerlukan koneksi internet untuk memuat library dan model saat pertama dipakai.
5. Ganti pilihan pra-pemrosesan untuk membandingkan sinyal mentah dan normalisasi lebar bahu. Grafik menampilkan 30 detik terakhir; estimasi laju baru tersedia setelah minimal 15 detik dan pola puncak yang cukup stabil.
6. Tekan **Matikan kamera** setelah selesai. Pengukuran ini untuk eksperimen kelas, bukan diagnosis medis.

## Rancangan Pipeline

![Diagram pipeline aplikasi pelacak napas](C:\Users\USER\Documents\GitHub\stm-if25-40305-123140141\03_respiratory_tracking\pipeline-respiratory-tracking.png)

### Alasan tiap langkah

- **Webcam live:** meminta izin eksplisit dan membaca frame langsung; tidak ada jalur unggah video.
- **Klasik — deteksi wajah + block matching:** tombol **Scan bahu otomatis** menjalankan MediaPipe Face Detector untuk menemukan kotak wajah, lalu memperkirakan ROI bahu tepat di bawahnya. Model deteksi wajah hanya membantu inisialisasi ROI; pelacakan gerak berikutnya tetap menggunakan block matching, bukan landmark pose. Perkiraan ROI bukan deteksi bahu langsung: periksa kotak yang tampil dan koreksi dengan **Sesuaikan ROI** bila perlu. Jika wajah tidak ditemukan setelah 15 detik atau model gagal dimuat, gunakan ROI manual.
- **Block matching:** grid patch 4 × 3 di dalam ROI dicocokkan ke frame berikutnya lewat pencarian lokal ±9 piksel. Patch dengan galat rata-rata intensitas di bawah 32 dianggap cocok; posisi vertikal rata-rata patch yang valid menjadi sinyal. Cara ini tidak memakai pose landmark, tetapi peka terhadap tekstur, perubahan cahaya, gerakan kamera, dan kesalahan ROI.
- **Pose — MediaPipe:** menggunakan landmark bahu kiri/kanan (indeks 11 dan 12). Rata-rata posisi vertikal kedua bahu mengurangi ketergantungan pada satu sisi; jarak mendatar antarbahu dipakai sebagai ukuran lebar bahu.
- **Pra-pemrosesan:** opsi mentah memakai posisi vertikal; opsi normalisasi membagi posisi dengan jarak antarbahu (klasik: lebar ROI sebagai proksi). Sinyal dibalik karena koordinat gambar bertambah ke bawah, sehingga gerakan bahu ke atas menjadi puncak positif. EMA mengurangi jitter cepat dan baseline adaptif mengurangi perubahan posisi lambat.
- **Deteksi puncak:** kandidat puncak harus melewati ambang relatif terhadap variasi sinyal terbaru. Puncak dipisahkan minimal 1,5 detik; laju dihitung dari median interval puncak yang masuk akal. Estimasi ditahan sampai tersedia minimal 15 detik data dan sekurangnya dua puncak.
- **Visualisasi:** plot menggeser jendela 30 detik secara real-time; status kualitas tracking dan status data belum cukup membantu menilai hasil, bukan hanya angka laju.

## Parameter penting

| Parameter | Nilai | Fungsi |
|---|---:|---|
| Interval sampel | 100 ms (~10 Hz) | Frekuensi pembacaan frame dan pembaruan sinyal |
| Jendela grafik | 30 detik | Rentang sinyal yang ditampilkan |
| Deteksi wajah | Konfidensi minimum 0,5; maksimal 15 detik | Menemukan wajah untuk memperkirakan ROI bahu; scan mencoba ulang tiap 500 ms |
| Perkiraan ROI | Lebar 2,8 × lebar wajah; tinggi 1,5 × tinggi wajah; mulai 1,12 × tinggi wajah di bawah wajah | Menempatkan kotak tracking di area bahu; sesuaikan manual bila tidak pas |
| Titik patch klasik | Grid 4 × 3 | Titik pencocokan di dalam ROI |
| Ukuran patch klasik | 7 × 7 piksel | Area intensitas untuk block matching |
| Jangkauan pencarian klasik | ±9 piksel/frame | Batas pencarian perpindahan lokal |
| Ambang galat patch | <32 (rata-rata selisih intensitas) | Menerima atau menolak kecocokan patch |
| Minimum patch valid | 3 titik dan ≥35% dari titik aktif | Menentukan apakah tracking cukup andal untuk sampel |
| Ambang visibilitas pose | 0,4 untuk kedua bahu | Landmark di bawah ambang tidak dipakai |
| MediaPipe Tasks Vision | 0.10.35 | Versi library browser untuk detektor wajah dan Pose Landmarker |
| EMA | α = 0,25 | Penghalusan sinyal |
| Baseline | skala waktu 8 detik | Mengurangi perubahan posisi lambat |
| Ambang puncak | 0,25 × simpangan baku sinyal 12 detik terakhir | Mengabaikan puncak kecil yang berpotensi berupa noise |
| Jarak puncak | Minimal 1,5 detik; interval diterima 1,5–10 detik | Membatasi laju terhitung hingga sekitar 40 napas/menit dan membuang interval ekstrem |
| Data minimum | 15 detik dan ≥2 puncak | Status sebelum estimasi laju ditampilkan |



## Tabel uji

Berikut hasil uji yang diberikan. Selisih absolut dihitung dengan rumus `|uji − pembanding manual|` dalam napas/menit.

![Gambar tabel hasil uji respirasi](./tabel-hasil-uji.jpg)

| Metode | Pra-pemrosesan | Uji (napas/menit) | Pembanding manual (napas/menit) | Selisih absolut (napas/menit) |
|---|---|---:|---:|---:|
| Klasik — block matching | Mentah | 26 | 16 | 10 |
| Klasik — block matching | Normalisasi lebar bahu | 33 | 17 | 16 |
| Pose — MediaPipe | Mentah | 25 | 16 | 9 |
| Pose — MediaPipe | Normalisasi lebar bahu | 26 | 19 | 7 |

## Kesimpulan metode dan pra-pemrosesan

Berdasarkan nilai yang tercantum, **Pose — MediaPipe dengan normalisasi lebar bahu** memiliki selisih terkecil terhadap hitungan manual, yaitu 7 napas/menit. Berikutnya adalah Pose mentah (9), klasik mentah (10), lalu klasik dengan normalisasi (16). Keempat estimasi lebih tinggi daripada pembanding manual; pada data ini normalisasi memperkecil selisih untuk Pose, tetapi memperbesarnya untuk metode klasik. Hasil ini hanya berlaku untuk pengukuran yang tercantum. Karena jumlah ulangan, kondisi pengambilan, dan kestabilan tracking belum dicatat, hasil belum cukup untuk menyimpulkan konfigurasi mana yang paling konsisten secara umum. Ulangi tiap konfigurasi pada kondisi dan durasi yang sama, lalu bandingkan median selisih absolut serta kestabilan tracking.

## Keterbatasan

- Gerakan bahu adalah proksi gerak pernapasan, bukan pengukuran aliran udara; bicara, postur, gerakan lengan, dan gerakan tubuh dapat mengubah sinyal.
- Deteksi wajah dan pose memerlukan internet untuk mengunduh library/model. Jika wajah tidak terlihat, deteksi wajah gagal, atau perkiraan ROI kurang tepat, atur ROI klasik secara manual.
- Block matching dapat kehilangan patch ketika ROI kurang bertekstur, pencahayaan berubah, atau perpindahan terlalu besar. Atur ROI ulang bila status tracking hilang.
- Pose dapat gagal saat bahu tertutup atau pencahayaan buruk.
- Filter dan deteksi puncak dibuat untuk demonstrasi. Estimasi dapat terlambat, melewatkan napas dangkal, atau salah menghitung gerakan lain.
- Kamera memerlukan HTTPS atau localhost dan izin browser. Pemrosesan frame terjadi lokal, tetapi aset MediaPipe dimuat dari CDN/Google saat metode pose dipilih.
- Hasil bukan alat medis atau diagnosis.

## Bagian yang dibantu AI

AI membantu menyusun kerangka aplikasi web, implementasi awal tracking klasik dan integrasi MediaPipe, antarmuka, dokumentasi pipeline, serta merapikan tabel dan menghitung selisih dari data uji yang diberikan penulis. Pengambilan data lapangan dan validasi hitungan manual dilakukan oleh penulis tugas.
