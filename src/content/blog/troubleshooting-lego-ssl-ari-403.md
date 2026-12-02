---
title: "Troubleshooting Renew SSL Lego: Error 403 ARI Replaces"
description: "Mengatasi error 403 ACME ARI 'replaces' saat renew SSL Let's Encrypt menggunakan Lego v5 dengan DNS Cloudflare, plus cara migrasi akun email."
pubDate: "2026-12-02"
tags: [ssl, letsencrypt, lego, docker, cloudflare, devops, troubleshooting]
draft: false
---

Menjalankan perpanjangan (*renewal*) sertifikat SSL wildcard Let's Encrypt menggunakan container `goacme/lego` biasanya cukup dengan satu baris perintah Docker. Namun saat melakukan *renew* rutin pada server produksi dengan `lego` versi **5.8.2** dan plugin DNS-01 Cloudflare, prosesnya sempat terhenti oleh dua perilaku baru: jeda acak hampir 5 menit dan error **HTTP 403** terkait **ARI (`replaces`)**.

Artikel ini membedah secara lengkap apa yang terjadi di balik layar, mengapa ARI sekarang aktif secara default, bagaimana cara mendiagnosis ketidakcocokan akun ACME di direktori `.lego`, serta langkah penyelesaiannya sampai sertifikat baru aktif di Nginx.

---

## 1. Konteks Awal: Command Renew yang Dipakai

Setup server menggunakan Docker container `goacme/lego` dengan volume lokal `./lego` yang di-mount ke `/.lego`, serta DNS-01 challenge melalui Cloudflare:

```bash
docker run -it --rm \
  -e CLOUDFLARE_EMAIL=user@example.com \
  -e CLOUDFLARE_API_KEY=<CLOUDFLARE_GLOBAL_API_KEY> \
  -v ./lego:/.lego \
  goacme/lego run \
  --dns cloudflare \
  --dns.resolvers 9.9.9.9:53 \
  -d "example.my.id" -d "*.example.my.id"
```

Sekilas tidak ada yang aneh dengan command di atas. Namun ketika dijalankan, muncul dua kendala beruntun.

---

## 2. Kendala Pertama: Proses Terlihat "Hang" karena Random Delay

Begitu container berjalan, output berhenti di baris berikut selama beberapa menit:

```text
INFO  Renewing certificate cert-name=example.my.id
INFO  Trying renewal. cert-name=example.my.id time-remaining=""
INFO  renewal: random delay. sleep=4m54.625370586s
```

Pada `lego` versi terbaru, perintah `run` (yang juga menangani proses *renewal*) secara default menambahkan **jeda acak (*random sleep*) hingga ~5 menit** sebelum benar-benar menghubungi server ACME. Tujuannya adalah mencegah efek *thundering herd*—ketika ribuan server yang menjalankan cronjob pada jam `00:00` menembak API Let's Encrypt secara bersamaan.

Saat dijalankan di cronjob otomatis, delay ini memang bagus. Namun saat kita sedang *troubleshooting* interaktif di terminal, menunggu 5 menit setiap kali mencoba sangat tidak efisien.

Untuk melewati jeda acak saat debugging manual, tambahkan flag `--no-random-sleep` (serta `--log.format text` jika ingin log bersih tanpa kode warna ANSI):

```bash
docker run --rm \
  -e CLOUDFLARE_EMAIL=user@example.com \
  -e CLOUDFLARE_API_KEY=<CLOUDFLARE_GLOBAL_API_KEY> \
  -v ./lego:/.lego \
  goacme/lego --log.format text run \
  --no-random-sleep \
  --dns cloudflare \
  --dns.resolvers 9.9.9.9:53 \
  -d "example.my.id" -d "*.example.my.id"
```

---

## 3. Kendala Kedua: Error 403 `Could not validate ARI 'replaces' field`

Setelah jeda acak dilewati, proses langsung menembak endpoint `new-order` milik Let's Encrypt dan gagal dengan error berikut:

```text
level=INFO msg="Renewing certificate" cert-name=example.my.id
level=INFO msg="Trying renewal." cert-name=example.my.id time-remaining=""
level=INFO msg="Obtaining bundled SAN certificate." domains="example.my.id, *.example.my.id"
level=WARN msg="retry: acme: error: 403 :: POST :: https://acme-v02.api.letsencrypt.org/acme/new-order :: urn:ietf:params:acme:error:unauthorized :: Could not validate ARI 'replaces' field :: requester account did not request the certificate being replaced by this order"
level=ERROR msg=Error error="renew certificate: could not obtain the certificate for \"example.my.id\": unable to communicate with the API server: error: Post \"https://acme-v02.api.letsencrypt.org/acme/new-order\": POST https://acme-v02.api.letsencrypt.org/acme/new-order giving up after 1 attempt(s): acme: error: 403 :: POST :: https://acme-v02.api.letsencrypt.org/acme/new-order :: urn:ietf:params:acme:error:unauthorized :: Could not validate ARI 'replaces' field :: requester account did not request the certificate being replaced by this order"
```

Perhatikan kalimat kuncinya:

> `Could not validate ARI 'replaces' field :: requester account did not request the certificate being replaced by this order`

Artinya, server Let's Encrypt menolak permintaan *renewal* karena **akun ACME yang mengirim request saat ini berbeda dengan akun ACME yang dulu menerbitkan sertifikat tersebut**.

---

## 4. Apa Itu ARI dan Mengapa Aktif Secara Default?

**ARI** adalah singkatan dari **ACME Renewal Information** (didefinisikan dalam **RFC 9773**). Di ekosistem `lego` (seri v4 akhir hingga v5) dan Let's Encrypt, ARI diaktifkan secara default karena tiga alasan utama:

1. **Jadwal Renew Dinamis (`suggestedWindow`):**
   Sebelumnya, ACME client hanya mengandalkan aturan statis (misalnya memperpanjang sertifikat saat sisa masa berlaku tinggal 1/3 atau 30 hari). Dengan ARI, CA (Let's Encrypt) dapat memberitahu client jendela waktu terbaik untuk melakukan renew agar beban trafik ke server CA lebih merata.
2. **Respon Cepat Saat Insiden / Revokasi Massal:**
   Jika CA menemukan bug validasi atau masalah keamanan yang mengharuskan pencabutan sertifikat lebih awal, CA cukup memperbarui informasi di endpoint ARI. Client yang mendukung ARI akan otomatis memperpanjang sertifikat lebih cepat sebelum sertifikat lama benar-benar dicabut.
3. **Menghindari Rate Limit:**
   Saat melakukan perpanjangan, client mengirim field `replaces` yang berisi identifier sertifikat lama. Dengan begitu, CA tahu bahwa order baru ini adalah pengganti (*replacement*) sertifikat yang sudah ada—bukan penerbitan baru yang terpisah.

Namun, ada syarat mutlak pada validasi `replaces` di sisi Let's Encrypt: **akun ACME pemohon harus sama dengan akun ACME penerbit sertifikat yang akan digantikan**.

---

## 5. Investigasi Akar Masalah di Direktori `./lego`

Untuk memastikan penyebab ketidakcocokan akun, kita cek isi folder `accounts` dan `certificates` di dalam volume `./lego`:

```bash
ls -la ./lego/accounts/acme-v02.api.letsencrypt.org/
ls -la ./lego/certificates/
```

Hasilnya memperlihatkan petunjuk yang sangat jelas:

```text
# Isi ./lego/accounts/acme-v02.api.letsencrypt.org/
drwx------ 2 root root 4 Sep  3 03:09 noemail@example.com

# Isi ./lego/certificates/
-rw------- 1 root root 4844 Sep  3 02:47 example.my.id.crt
-rw------- 1 root root 3526 Sep  3 02:47 example.my.id.issuer.crt
-rw------- 1 root root  236 Sep  3 02:47 example.my.id.json
-rw------- 1 root root  227 Sep  3 02:47 example.my.id.key
```

Ada dua fakta penting dari output tersebut:

1. **Akun `noemail@example.com`:**
   Karena pada command Docker tidak menyertakan flag `--email` (atau `-m`), `lego` otomatis membuat akun fallback bernama `noemail@example.com`. (Variabel `CLOUDFLARE_EMAIL` hanya digunakan untuk autentikasi API Cloudflare, bukan untuk registrasi akun ACME Let's Encrypt.)
2. **Selisih Timestamp Pembuatan:**
   Sertifikat `example.my.id.crt` dibuat pada `Sep 3 02:47`, sedangkan folder akun `noemail@example.com` baru dibuat pada `Sep 3 03:09` (22 menit setelahnya). Artinya, sertifikat lama tersebut diterbitkan oleh akun ACME lain—kemungkinan dari server sebelumnya atau direktori `.lego` sempat di-reset sebelum menerbitkan domain lain.

Alurnya bisa digambarkan seperti ini:

```text
[ Lokal: ./lego/ ]
  ├── certificates/example.my.id.crt   (Diterbitkan oleh Akun A pada 02:47)
  └── accounts/.../noemail@example.com (Akun B, baru dibuat pada 03:09)
          │
          ▼  lego run (ARI aktif default)
[ POST /acme/new-order ]
  ├── Account Key : Akun B (noemail@example.com)
  └── ARI replaces: Cert ID milik example.my.id.crt (Akun A)
          │
          ▼
[ Let's Encrypt Server ]
  └── Cek kepemilikan: Akun B != Akun A
  └── TOLAK: 403 unauthorized (Could not validate ARI 'replaces' field)
```

---

## 6. Cara Mengatasi Masalah

Ada dua pendekatan yang bisa dipilih tergantung apakah Anda ingin tetap memakai akun yang ada atau sekalian bermigrasi ke akun email asli.

### Solusi A: Tetap Pakai Akun yang Ada dengan `--ari-disable`

Jika tujuannya hanya membuat renew berhasil secepatnya tanpa mengubah akun ACME lokal, cukup tambahkan `--ari-disable` (dan `--no-random-sleep` agar langsung jalan):

```bash
docker run --rm \
  -e CLOUDFLARE_EMAIL=user@example.com \
  -e CLOUDFLARE_API_KEY=<CLOUDFLARE_GLOBAL_API_KEY> \
  -v ./lego:/.lego \
  goacme/lego --log.format text run \
  --ari-disable \
  --no-random-sleep \
  --dns cloudflare \
  --dns.resolvers 9.9.9.9:53 \
  -d "example.my.id" -d "*.example.my.id"
```

Dengan `--ari-disable`, `lego` tidak lagi mengirim field `replaces` saat memanggil `new-order`, sehingga Let's Encrypt memvalidasi tantangan DNS-01 secara normal dan menerbitkan sertifikat baru:

```text
level=INFO msg="The server validated our request." domain=*.example.my.id
level=INFO msg="The server validated our request." domain=example.my.id
level=INFO msg="Validations succeeded; requesting certificates." domains="example.my.id, *.example.my.id"
level=INFO msg="Server responded with a certificate." domains="example.my.id, *.example.my.id"
level=INFO msg="Writing file." filepath=/.lego/certificates/example.my.id.crt
level=INFO msg="Writing file." filepath=/.lego/certificates/example.my.id.issuer.crt
level=INFO msg="Writing file." filepath=/.lego/certificates/example.my.id.key
level=INFO msg="Writing file." filepath=/.lego/certificates/example.my.id.json
```

### Solusi B: Migrasi Sekaligus ke Akun Email Asli (Direkomendasikan)

Menggunakan `noemail@example.com` tidak disarankan untuk jangka panjang karena Anda tidak akan menerima notifikasi email dari Let's Encrypt jika ada masalah sertifikat atau perubahan kebijakan.

Untuk berpindah ke email asli tanpa memicu prompt interaktif Terms of Service, tambahkan flag `-a` (`--accept-tos`) dan `--email`:

```bash
docker run -it --rm \
  -e CLOUDFLARE_EMAIL=user@example.com \
  -e CLOUDFLARE_API_KEY=<CLOUDFLARE_GLOBAL_API_KEY> \
  -v ./lego:/.lego \
  goacme/lego run \
  -a --email user@example.com \
  --ari-disable \
  --no-random-sleep \
  --dns cloudflare \
  --dns.resolvers 9.9.9.9:53 \
  -d "example.my.id" -d "*.example.my.id"
```

**Catatan penting:**
- Pada **renew pertama** setelah mengganti `--email`, `--ari-disable` **wajib** disertakan karena sertifikat sebelumnya masih tercatat atas nama akun lama (`noemail@example.com`).
- Setelah sertifikat berhasil diperbarui dengan akun email baru, kepemilikan sertifikat di sisi Let's Encrypt sudah sinkron dengan akun baru tersebut. Pada siklus renew berikutnya (3 bulan kemudian), flag `--ari-disable` boleh dipertahankan atau dilepas kembali jika ingin memanfaatkan fitur ARI secara penuh.

### Alternatif Lain: Backup & Terbitkan Ulang

Jika tidak ingin menggunakan `--ari-disable`, Anda juga bisa memindahkan file sertifikat lama (`example.my.id.*`) di dalam `./lego/certificates/` ke folder backup sementara, lalu menjalankan `lego run` seperti biasa. Karena file `.crt` lokal tidak ditemukan, `lego` akan menganggapnya sebagai penerbitan sertifikat baru tanpa mengirim field `replaces`.

---

## 7. Verifikasi Sertifikat dan Reload Nginx

Setelah proses `lego` selesai dengan exit code `0`, pastikan tanggal masa berlaku sertifikat benar-benar sudah berubah menggunakan `openssl`:

```bash
openssl x509 -in ./lego/certificates/example.my.id.crt -noout -dates
```

Contoh output yang valid:

```text
notBefore=Dec  2 01:40:49 2026 GMT
notAfter=Mar  2 01:40:48 2027 GMT
```

Jika sertifikat di-mount langsung ke container Nginx (misalnya `vps-nginx`), jangan lupa me-reload konfigurasi Nginx agar sertifikat baru langsung terbaca tanpa memutus koneksi yang sedang berjalan:

```bash
docker exec vps-nginx nginx -t && docker exec vps-nginx nginx -s reload
```

---

## 8. Ringkasan Checklist agar Tidak Terulang

1. **Selalu sertakan `-a --email <email_anda>`** sejak awal di perintah `lego` agar tidak memakai akun default `noemail@example.com`.
2. **Backup seluruh isi folder `./lego/`** (termasuk `accounts/` dan `certificates/`). Memindahkan sertifikat tanpa memindahkan akun ACME-nya akan memicu error ARI `403` saat renew di `lego` v5+.
3. **Gunakan `--no-random-sleep` hanya saat eksekusi manual/interaktif**; biarkan random delay aktif jika command dijalankan lewat cronjob otomatis.
4. **Gunakan `--ari-disable` saat migrasi akun** atau saat sertifikat lokal berasal dari akun ACME yang berbeda.
