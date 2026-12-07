---
title: "PHP Octane Tumbang di 23.000 Baris: Pindah Export Excel ke Browser"
description: "Mengatasi OOM PHP Octane saat export 23.979 baris Excel dengan memindahkan generate .xlsx ke Web Worker ExcelJS dan paginasi API 500 baris."
pubDate: 2026-12-07
tags: [php, laravel, exceljs, web-worker, performance]
draft: false
---

Empat kali request `GET` export Excel dengan **23.979 baris × 32 kolom** (~767 ribu sel) sudah cukup untuk menjatuhkan container PHP Octane di produksi. Tiga request berakhir `HTTP 500` setelah 35–44 detik, satu terputus `499`, disusul **371 status `503`** di access log Nginx sebelum container `unhealthy`, dihancurkan, dan restart otomatis.

Masalahnya bukan query database yang lambat, dan bukan juga limit Nginx. Akar masalahnya ada di satu keputusan arsitektur: membiarkan worker PHP merakit file `.xlsx` secara sinkron di memori.

Dengan memindahkan proses generate `.xlsx` ke browser lewat **paginasi API 500 baris/halaman** dan **Web Worker ExcelJS**, beban memori server turun drastis dan batas aman export naik lebih dari dua kali lipat — dari gagal di ~23.000 baris menjadi stabil hingga **50.000 baris**.

---

## Kenapa `FromGenerator` dan `lazy(1000)` tidak menyelamatkan PHP

Di Laravel, pola standar export besar dengan `Maatwebsite\Excel` biasanya memakai `FromGenerator` dan `lazy(1000)`:

```php
foreach ($this->query->orderBy('created_at', 'desc')->lazy(1000) as $item) {
    yield $this->row($item, $index++);
}
```

Banyak yang mengira `lazy(1000)` membuat penggunaan memori tetap datar. Faktanya, `lazy(1000)` hanya membatasi jumlah model Eloquent yang diambil dari database dalam satu waktu. Di lapisan bawahnya, `PhpSpreadsheet` tetap menampung seluruh matriks sel workbook di memori PHP sebelum menulis file `.xlsx`.

Saat dijalankan di atas **Laravel Octane** (worker yang hidup panjang dan melayani banyak request), lonjakan memori dari satu request export raksasa langsung memengaruhi kesehatan worker dan memicu `503` beruntun untuk pengguna lain.

---

## Arsitektur Baru: Server Kirim JSON Per Halaman, Browser Rakit `.xlsx`

Alih-alih memaksa PHP merakit workbook, tanggung jawab dibagi dua:

```text
[ Browser Main Thread: useSpreadsheetExport ]
   │
   ├─ Pre-check: totalCount <= 0 (warning) | >= 50.000 (tolak)
   │
   ├─ Loop page = 1..N (AbortController + retry HTTP 429)
   │     └─► POST /api/.../export-page (500 baris JSON, Cache-Control: no-store)
   │
   └─► Kirim tiap halaman ke Web Worker
         │
         ▼
[ Web Worker: spreadsheet-export.worker.js (ExcelJS) ]
   │
   ├─ Append rows, column_meta, row_meta, footer_rows
   ├─ Update progress & memory ke SpreadsheetExportModal
   └─► Selesai ─► workbook.xlsx.writeBuffer() ─► Blob download
```

Server tidak lagi memegang file `.xlsx` di memori. Setiap request API hanya mengambil **500 baris** dari database, memetakan nilainya, lalu mengembalikan JSON ringan.

---

## Kontrak Backend: Paginasi 500 Baris & Guardrail 50.000 Baris

Untuk menghindari duplikasi di banyak controller laporan, logika paginasi dipusatkan pada dua trait PHP:

1. **`PaginatesExportRows`** di kelas export untuk mengambil slice data per halaman:

```php
public function rowsForPage(Builder $query, int $page, int $perPage, ?int $total = null): array
{
    $total ??= (clone $query)->count();
    $items = (clone $query)->forPage($page, $perPage)->get();

    $rows = $items->values()->map(
        fn ($item, int $offset) => $this->row($item, (($page - 1) * $perPage) + $offset + 1)
    )->all();

    $hasMore = ($page * $perPage) < $total;
    // ...opsional row_meta, footer_rows, dan footer_block di halaman terakhir
}
```

2. **`HandlesSpreadsheetExportPage`** di API controller untuk membatasi ukuran halaman, mewajibkan filter aktif, dan menolak dataset yang terlalu besar sebelum paginasi dimulai:

```php
public const EXPORT_PAGE_SIZE = 500;
public const EXPORT_MAX_ROWS = 50000;

protected function respondExportPage(Builder $query, object $export, int $page): JsonResponse
{
    $total = (clone $query)->count();

    if ($total >= self::EXPORT_MAX_ROWS) {
        throw_validation_add_errors([
            'filter' => 'Jumlah data mencapai batas maksimal 50.000 baris, silakan persempit filter Anda.',
        ]);
    }

    $result = $export->rowsForPage($query, $page, self::EXPORT_PAGE_SIZE, $total);

    return response()
        ->json([
            'columns' => $export->headings(),
            'rows' => $result['rows'],
            'total' => $result['total'],
            'page' => $page,
            'per_page' => $result['per_page'],
            'has_more' => $result['has_more'],
            'is_last_page' => ! $result['has_more'],
        ])
        ->header('Cache-Control', 'no-store');
}
```

Beberapa detail penting di sisi backend:
- **Wajib ada filter aktif** (`hasActiveExportFilter`): mencegah user melakukan export seluruh tabel tanpa sengaja.
- **`Cache-Control: no-store`**: memastikan respons halaman export yang berisi data finansial/operasional tidak tersimpan di cache browser atau proxy.
- **Ringkasan di halaman terakhir**: `summaryRow()` dan `footerBlock()` hanya dihitung dan dikirim ketika `! $hasMore`, bukan di setiap halaman.

---

## Frontend: Hook Reusable, Web Worker, dan Penanganan Edge Case

Di sisi React, seluruh alur dibungkus dalam hook `useSpreadsheetExport` dan komponen `SpreadsheetExportModal`:

- **Pre-check sebelum request**: jika `totalCount >= 50000`, tampilkan toast error langsung tanpa memukul API. Jika `totalCount <= 0` (atau `res.rows` di halaman 1 kosong), tampilkan toast warning *"Tidak ada data untuk di-export"* tanpa mengunduh file `.xlsx` kosong.
- **Bisa dibatalkan kapan saja**: setiap fetch terhubung ke `AbortController`. Saat user menekan tombol *Cancel* di modal, request jaringan dihentikan dan Web Worker langsung di-terminate.
- **Tahan terhadap rate limit (`HTTP 429`)**: karena 50.000 baris berarti ~100 request berturut-turut, hook membaca header `Retry-After` dan melakukan backoff yang tetap menghormati sinyal `abort`.
- **Main thread tidak membeku**: pembangunan sel `.xlsx` berjalan sepenuhnya di `spreadsheet-export.worker.js`. UI tetap responsif menampilkan persentase progres (`rowsBuilt / total`) dan tombol batal.

---

## Dari SheetJS ke ExcelJS: Kenapa Library Diganti di Tengah Jalan

Pada gelombang migrasi awal untuk tabel flat, kami memakai **SheetJS (`xlsx`)** dengan `aoa_to_sheet` dan `sheet_add_aoa`. Pendekatan ini cepat untuk data mentah, tetapi langsung mentok ketika harus memigrasikan export berbasis `FromView` (Blade HTML → Excel) yang punya:

- border sel, styling header, dan tinggi/lebar kolom (`column_meta`)
- format angka akuntansi dan baris subtotal (`footer_rows` / `footer_block`)
- metadata per baris (`row_meta`) untuk menandai kondisi tertentu

SheetJS versi komunitas tidak mendukung styling sel. Akhirnya worker ditulis ulang menggunakan **`exceljs`**, backend menambahkan metadata `columnMeta()`, `rowMeta()`, dan `spreadsheetHeader()` di payload JSON, lalu komponen preview spreadsheet di aplikasi juga ikut dimigrasi ke `exceljs` sehingga dependency `xlsx` bisa dihapus sepenuhnya dari `package.json`.

---

## Strategi Transisi Aman: Dual-Mode Sebelum Hapus Route Lama

Agar migrasi puluhan endpoint export tidak merusak operasional, kelas export diubah menjadi **dual-mode** selama masa transisi:

- Trait `PaginatesExportRows` melayani endpoint API `export-page` yang baru.
- Interface `FromView` / `FromGenerator` lama tetap dipertahankan sementara untuk memverifikasi **paritas isi, tipe sel (teks vs numerik), format angka, dan urutan baris** antara file `.xlsx` lama dan hasil ExcelJS.

Begitu hasil unduhan terkonfirmasi identik, barulah tombol UI diarahkan ke `useSpreadsheetExport` dan route web legacy beserta view Blade-nya dihapus.

---

## Poin Praktis yang Bisa Langsung Diterapkan

1. **Jangan andalkan `lazy()` untuk export `PhpSpreadsheet`:** ia hanya menghemat memori Eloquent, bukan memori sel workbook.
2. **Pindahkan perakitan `.xlsx` ke Web Worker:** server cukup melayani JSON terpaginasi (misalnya 500 baris/halaman) dengan memori konstan.
3. **Pasang batas atas eksplisit dan pre-check 0 baris:** tolak di atas 50.000 baris agar browser user tidak kehabisan RAM, dan cegah download file kosong saat hasil query 0 baris.
4. **Pilih `ExcelJS` sejak awal jika butuh styling:** daripada memakai SheetJS lalu terbentur saat laporan membutuhkan border, lebar kolom, dan format angka.
5. **Siapkan retry `429` yang abort-aware:** export 50.000 baris dengan paginasi 500 baris menghasilkan ~100 request; tanpa penanganan rate limit dan cancel yang bersih, proses mudah gagal di tengah jalan.

---

## Referensi

- **Laravel Excel (`Maatwebsite\Excel`)**: [Dokumentasi Laravel Excel](https://laravel-excel.com/) — khususnya catatan penggunaan memori PhpSpreadsheet di [Exports Performance](https://docs.laravel-excel.com/4.x/exports/performance.html) dan [FromGenerator / Chunking](https://docs.laravel-excel.com/4.x/exports/data.html).
- **SheetJS (`xlsx`)**: [Dokumentasi SheetJS](https://docs.sheetjs.com/), [Array Utilities (`sheet_add_aoa`)](https://docs.sheetjs.com/docs/api/utilities/array/), dan [Repositori GitHub SheetJS](https://github.com/SheetJS/sheetjs).
- **ExcelJS (`exceljs`)**: [Repositori & Dokumentasi ExcelJS](https://github.com/exceljs/exceljs).
