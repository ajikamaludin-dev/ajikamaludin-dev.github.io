/**
 * Sumber kebenaran untuk positioning konsultasi & MVP.
 * Dipakai homepage sebagai konten utama. Angka bukti HANYA yang bisa
 * diverifikasi di `experience.ts` dan `products.ts` — tidak ada klaim karangan.
 */

export interface Service {
  title: string;
  description: string;
  deliverables: string[];
}

export interface ProcessStep {
  title: string;
  description: string;
}

export interface FaqItem {
  q: string;
  a: string;
}

export const consultingCopy = {
  eyebrow: "Konsultan Aplikasi Usaha & Server (MVP · VPS)",
  headline: "Punya ide aplikasi untuk usaha Anda? Dibangunkan sampai rilis.",
  subheadline:
    "Saya bantu pemilik usaha dan startup membuat aplikasi kasir atau sistem internal — " +
    "dari pencatatan stok sampai laporan — lalu merawat servernya agar tetap online dan aman. " +
    "Konsultasi awal gratis via WhatsApp, tanpa komitmen.",
  ctaPrimary: "Konsultasi gratis via WhatsApp",
  ctaSecondary: "Lihat contoh aplikasi",
  consultationMessage:
    "Halo, saya ingin konsultasi gratis terkait pembuatan aplikasi usaha (MVP), pengelolaan & keamanan server (VPS), atau rilis ke Google Play Store. Bisa kita diskusi?",
} as const;

export const services: Service[] = [
  {
    title: "Aplikasi kasir & internal untuk usaha Anda",
    description:
      "Catatan stok, kasir, dan laporan yang dulu di buku atau Excel sekarang tercatat otomatis " +
      "dan bisa dipantau dari HP atau komputer (versi awal aplikasi / MVP).",
    deliverables: [
      "Aplikasi disesuaikan dengan alur kerja tim Anda",
      "Panduan & pelatihan singkat lewat video atau WhatsApp",
      "Data usaha Anda tetap milik Anda dan bisa di-export",
    ],
  },
  {
    title: "Pengelolaan server agar tetap online",
    description:
      "Aplikasi Anda tetap berjalan stabil setiap hari tanpa Anda perlu mengurus hal teknis server (VPS) sama sekali.",
    deliverables: [
      "Server disiapkan dari awal sampai aplikasi bisa dibuka",
      "Backup data berkala agar catatan usaha tetap aman",
      "Dipantau rutin dan langsung ditangani bila ada gangguan",
    ],
  },
  {
    title: "Keamanan server & perlindungan data",
    description:
      "Server dan data pelanggan Anda kami jaga agar tidak mudah dibobol, disalahgunakan, atau mengalami down mendadak.",
    deliverables: [
      "Pemeriksaan celah keamanan & penguncian akses server",
      "Koneksi terenkripsi (HTTPS/SSL) dan perlindungan dari upaya bobol",
      "Pembaruan keamanan sistem secara berkala",
    ],
  },
  {
    title: "Rilis aplikasi ke Google Play Store",
    description:
      "Kami urus seluruh proses pendaftaran sampai aplikasi Android Anda lolos pemeriksaan dan resmi tayang di Google Play Store.",
    deliverables: [
      "Penyiapan kunci resmi aplikasi & halaman di Play Store",
      "Pendampingan penyesuaian aturan dan kebijakan Google Play",
      "Akun Google Play Store tetap atas nama Anda sendiri",
    ],
  },
];

export const servicePricingNote =
  "Biaya & estimasi waktu tertulis di proposal sebelum pekerjaan dimulai — tidak ada biaya kejutan.";

export const processSteps: ProcessStep[] = [
  {
    title: "Konsultasi awal",
    description:
      "Diskusi gratis via WhatsApp untuk memahami kebutuhan usaha atau kondisi server Anda — tanpa komitmen.",
  },
  {
    title: "Pemetaan kebutuhan & pemeriksaan",
    description:
      "Memetakan alur kerja dan fitur yang paling penting, atau memeriksa kondisi dan keamanan server Anda saat ini.",
  },
  {
    title: "Proposal & kesepakatan",
    description:
      "Lingkup pekerjaan, estimasi waktu, dan biaya pasti ditetapkan tertulis sebelum pekerjaan dimulai.",
  },
  {
    title: "Pengerjaan & review berkala",
    description:
      "Aplikasi atau server dibangun bertahap dengan sesi cek rutin supaya hasilnya tetap sesuai kebutuhan usaha Anda.",
  },
  {
    title: "Serah terima & pendampingan",
    description:
      "Serah terima akses penuh, dokumentasi penggunaan, serta opsi pendampingan bulanan bila dibutuhkan.",
  },
];

export const engagementModel =
  "Per proyek (pembuatan aplikasi / setup server) atau pendampingan bulanan — lingkup & biaya disepakati di awal.";

export const homeFaqs: FaqItem[] = [
  {
    q: "Konsultasinya bayar atau tidak? Apa yang terjadi setelah saya chat?",
    a: "Konsultasi awal gratis dan tanpa komitmen. Setelah Anda chat via WhatsApp, kita diskusi singkat tentang kebutuhan usaha atau kondisi server Anda, lalu saya bantu petakan opsi solusi yang paling masuk akal sebelum masuk ke proposal.",
  },
  {
    q: "Saya tidak paham teknologi sama sekali. Apakah bisa dibantu sampai bisa?",
    a: "Bisa. Anda tidak perlu memahami istilah teknis atau mengurus server. Saya bantu dari perencanaan, pembuatan, pelatihan singkat penggunaan untuk tim Anda lewat video atau WhatsApp, hingga dokumentasi praktis.",
  },
  {
    q: "Saya sudah pakai Excel atau buku catatan. Data saya bisa dipindah?",
    a: "Bisa. Data produk, pelanggan, atau catatan awal yang sudah ada di Excel bisa dibantu dipindahkan ke sistem baru agar tim Anda tidak perlu menginput ulang dari nol.",
  },
  {
    q: "Berapa biaya server bulanannya? Siapa yang membayar ke penyedia server?",
    a: "Biaya sewa server dibayarkan langsung ke penyedia server (VPS) menggunakan akun milik Anda sendiri agar transparansinya penuh dan aset tetap atas nama Anda. Besarnya menyesuaikan skala pemakaian dan akan dijelaskan di awal sebelum mulai.",
  },
  {
    q: "Kalau nanti berhenti pendampingan, aplikasi dan data saya bagaimana?",
    a: "Aplikasi, kode sumber, server, dan seluruh data usaha tetap menjadi milik Anda. Pada tahap serah terima, seluruh akses dan dokumentasi diserahkan penuh sehingga Anda bebas melanjutkan sendiri atau dengan tim lain.",
  },
  {
    q: "Berapa lama pengerjaan dan bagaimana sistem pembayarannya?",
    a: "Durasi dan biaya bergantung pada lingkup fitur yang dibutuhkan. Keduanya selalu dihitung dan disepakati secara tertulis di proposal sebelum pekerjaan dimulai, dengan skema pembayaran bertahap sesuai progres.",
  },
];
