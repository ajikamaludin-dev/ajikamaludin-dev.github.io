---
title: "NAT Port VPS ke Server Lokal via OpenVPN dan Policy Routing"
description: "Panduan lengkap meneruskan port 22, 80, dan 443 IP publik VPS ke server lokal Debian via OpenVPN dengan DNAT, CONNMARK, dan policy routing."
pubDate: 2026-12-12
tags: [networking, openvpn, debian, vps, iptables, linux]
draft: false
---

Menjalankan server di jaringan lokal (rumah atau kantor) di belakang NAT ISP berarti tidak memiliki IP publik statis. Salah satu pola yang paling bersih untuk mengekspos layanan lokal adalah memasang VPS ber-IP publik sebagai gerbang depan, menghubungkannya ke server lokal melalui tunnel **OpenVPN**, lalu meneruskan port spesifik (`22`, `80`, `443`) menggunakan **DNAT**.

Masalahnya, sekadar membuat aturan `DNAT` di VPS hampir selalu berujung *timeout*. Paket memang masuk ke server lokal lewat `tun0`, tetapi balasannya keluar lewat gateway ISP lokal (*asymmetric routing*). Artikel ini membahas konfigurasi langkah demi langkah di **Debian**—mulai dari setup OpenVPN, *port forwarding* di VPS, hingga `CONNMARK` dan *policy routing* di server lokal agar trafik balasan selalu kembali lewat tunnel yang sama tanpa menghilangkan IP asli klien.

---

## 1. Kenapa DNAT Saja Gagal & Solusi Policy Routing

<svg viewBox="0 0 760 340" role="img" aria-label="Perbandingan alur paket tanpa policy routing yang gagal karena asymmetric routing dan dengan CONNMARK policy routing yang berhasil kembali melalui tunnel OpenVPN" style="width:100%;height:auto;display:block;margin:1.5rem 0;border-radius:0.5rem;border:1px solid var(--color-border-subtle, #3f3f46);background:var(--color-surface-raised, #18181b);">
  <title>Perbandingan Asymmetric Routing vs Policy Routing</title>
  <defs>
    <marker id="arrow-accent" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-accent, #38bdf8)" />
    </marker>
    <marker id="arrow-muted" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-fg-muted, #a1a1aa)" />
    </marker>
    <marker id="arrow-err" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444" />
    </marker>
  </defs>
  <!-- Bagian Atas: Tanpa Policy Routing -->
  <text x="24" y="30" fill="#ef4444" font-size="13" font-weight="600" font-family="var(--font-sans, sans-serif)">1. Tanpa Policy Routing (Asymmetric Routing -> Timeout)</text>
  <rect x="24" y="48" width="130" height="54" rx="6" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="89" y="72" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">Client Internet</text>
  <text x="89" y="90" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">203.0.113.50</text>
  <rect x="224" y="48" width="150" height="54" rx="6" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="299" y="72" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">VPS (DNAT)</text>
  <text x="299" y="90" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">eth0 -&gt; tun0 (10.8.0.1)</text>
  <rect x="444" y="48" width="145" height="54" rx="6" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="516" y="72" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">Server Lokal</text>
  <text x="516" y="90" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">tun0 (10.8.0.2)</text>
  <rect x="628" y="48" width="110" height="54" rx="6" fill="none" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="4 3" />
  <text x="683" y="72" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">ISP Gateway</text>
  <text x="683" y="90" text-anchor="middle" fill="#ef4444" font-size="11" font-family="var(--font-mono, monospace)">192.168.1.1 (Drop)</text>
  <line x1="154" y1="68" x2="222" y2="68" stroke="var(--color-accent, #38bdf8)" stroke-width="1.8" marker-end="url(#arrow-accent)" />
  <text x="188" y="61" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">SYN</text>
  <line x1="374" y1="68" x2="442" y2="68" stroke="var(--color-accent, #38bdf8)" stroke-width="1.8" marker-end="url(#arrow-accent)" />
  <text x="408" y="61" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">tun0</text>
  <line x1="589" y1="75" x2="626" y2="75" stroke="#ef4444" stroke-width="1.8" stroke-dasharray="4 3" marker-end="url(#arrow-err)" />
  <text x="608" y="66" text-anchor="middle" fill="#ef4444" font-size="10" font-family="var(--font-mono, monospace)">eth0</text>
  <text x="516" y="122" text-anchor="middle" fill="#ef4444" font-size="11" font-family="var(--font-sans, sans-serif)">Balasan SYN-ACK keluar lewat default gateway ISP -&gt; klien menolak/timeout</text>
  <line x1="24" y1="145" x2="736" y2="145" stroke="var(--color-border-subtle, #3f3f46)" stroke-width="1" />
  <!-- Bagian Bawah: Dengan CONNMARK + Policy Routing -->
  <text x="24" y="172" fill="var(--color-accent, #38bdf8)" font-size="13" font-weight="600" font-family="var(--font-sans, sans-serif)">2. Dengan CONNMARK + Policy Routing (Simetris via tun0)</text>
  <rect x="24" y="192" width="130" height="64" rx="6" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="89" y="218" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">Client Internet</text>
  <text x="89" y="236" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">203.0.113.50</text>
  <rect x="224" y="192" width="150" height="64" rx="6" fill="none" stroke="var(--color-accent, #38bdf8)" stroke-width="1.5" />
  <text x="299" y="218" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">VPS (DNAT)</text>
  <text x="299" y="236" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">eth0 &lt;-&gt; tun0</text>
  <rect x="444" y="192" width="292" height="64" rx="6" fill="none" stroke="var(--color-accent, #38bdf8)" stroke-width="1.5" />
  <text x="590" y="215" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">Server Lokal (CONNMARK + ip rule)</text>
  <text x="590" y="234" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">mark 0x1 -&gt; table vpn_return (via 10.8.0.1)</text>
  <line x1="154" y1="212" x2="222" y2="212" stroke="var(--color-accent, #38bdf8)" stroke-width="1.8" marker-end="url(#arrow-accent)" />
  <text x="188" y="205" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">SYN</text>
  <line x1="374" y1="212" x2="442" y2="212" stroke="var(--color-accent, #38bdf8)" stroke-width="1.8" marker-end="url(#arrow-accent)" />
  <text x="408" y="205" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">tun0</text>
  <line x1="444" y1="238" x2="376" y2="238" stroke="#22c55e" stroke-width="1.8" marker-end="url(#arrow-muted)" />
  <text x="408" y="253" text-anchor="middle" fill="#22c55e" font-size="10" font-family="var(--font-mono, monospace)">SYN-ACK</text>
  <line x1="224" y1="238" x2="156" y2="238" stroke="#22c55e" stroke-width="1.8" marker-end="url(#arrow-muted)" />
  <text x="188" y="253" text-anchor="middle" fill="#22c55e" font-size="10" font-family="var(--font-mono, monospace)">balas</text>
  <text x="380" y="294" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-sans, sans-serif)">Trafik layanan kembali lewat tun0 (IP asli klien tetap terjaga) • Trafik internet normal server lokal tetap lewat ISP</text>
  <text x="380" y="314" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">SSH (:22) | HTTP (:80) | HTTPS (:443)</text>
</svg>

Saat klien di internet mengakses `http://<IP_PUBLIK_VPS>:80`, alur paketnya berjalan seperti ini:

1. VPS menerima paket TCP SYN dengan *source IP* asli klien (misal `203.0.113.50`) dan tujuan `<IP_PUBLIK_VPS>:80`.
2. Aturan `DNAT` di VPS mengubah tujuan paket menjadi `10.8.0.2:80` (IP tunnel server lokal), lalu mengirimnya lewat `tun0`.
3. Server lokal menerima paket dari `tun0`, memprosesnya di Nginx, lalu mengirim balasan `SYN-ACK` ke `203.0.113.50`.
4. Karena tabel routing utama (*main table*) di server lokal mengarah ke gateway ISP (`192.168.1.1`), balasan dikirim keluar lewat jaringan lokal—bukan kembali ke `tun0`. Klien menolak atau tidak pernah menerima paket tersebut.

Ada dua cara mengatasi ini:

- **Cara cepat (`MASQUERADE` di VPS)**: VPS mengganti *source IP* klien menjadi `10.8.0.1`. Cara ini mudah, tetapi server lokal kehilangan IP asli klien—log SSH, Nginx, dan Fail2ban hanya akan mencatat `10.8.0.1`.
- **Cara presisi (`CONNMARK` + Policy Routing di server lokal)**: Server lokal menandai setiap koneksi baru yang masuk lewat `tun0` menggunakan `iptables` (`CONNMARK`), lalu `ip rule` mengarahkan paket balasan dari koneksi bertanda tersebut ke tabel routing khusus yang gateway-nya `10.8.0.1` (`tun0`).

Dengan cara kedua, trafik internet biasa dari server lokal tetap melewati ISP lokal, sementara trafik layanan yang datang dari VPS selalu pulang lewat VPS dan IP asli klien tetap utuh.

---

## 2. Topologi & Asumsi

Panduan ini menggunakan dua mesin **Debian** (Debian 12 Bookworm / Debian 13 Trixie) dengan skema berikut:

<svg viewBox="0 0 760 220" role="img" aria-label="Diagram topologi jaringan antara Client Internet, VPS OpenVPN Server dengan IP Publik, dan Server Lokal Debian di belakang ISP Gateway" style="width:100%;height:auto;display:block;margin:1.5rem 0;border-radius:0.5rem;border:1px solid var(--color-border-subtle, #3f3f46);background:var(--color-surface-raised, #18181b);">
  <title>Topologi VPS OpenVPN DNAT ke Server Lokal</title>
  <defs>
    <marker id="topo-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-accent, #38bdf8)" />
    </marker>
  </defs>
  <!-- Internet -->
  <rect x="20" y="55" width="120" height="80" rx="8" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="80" y="88" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">Internet</text>
  <text x="80" y="108" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">Port 22, 80, 443</text>
  <!-- VPS -->
  <rect x="200" y="30" width="210" height="130" rx="8" fill="none" stroke="var(--color-accent, #38bdf8)" stroke-width="1.5" />
  <text x="305" y="54" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="13" font-weight="600" font-family="var(--font-sans, sans-serif)">VPS (Debian)</text>
  <text x="305" y="74" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">eth0: &lt;IP_PUBLIK_VPS&gt;</text>
  <text x="305" y="94" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">SSH Admin: :2222</text>
  <text x="305" y="114" text-anchor="middle" fill="var(--color-accent, #38bdf8)" font-size="11" font-family="var(--font-mono, monospace)">DNAT 22,80,443 -&gt; 10.8.0.2</text>
  <text x="305" y="138" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="11" font-family="var(--font-mono, monospace)">tun0: 10.8.0.1/24 (UDP 1194)</text>
  <!-- Server Lokal -->
  <rect x="490" y="30" width="250" height="130" rx="8" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="615" y="54" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="13" font-weight="600" font-family="var(--font-sans, sans-serif)">Server Lokal (Debian)</text>
  <text x="615" y="76" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="11" font-family="var(--font-mono, monospace)">tun0: 10.8.0.2/24</text>
  <text x="615" y="96" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">eth0: 192.168.1.10</text>
  <text x="615" y="116" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-mono, monospace)">GW ISP: 192.168.1.1</text>
  <text x="615" y="138" text-anchor="middle" fill="var(--color-accent, #38bdf8)" font-size="11" font-family="var(--font-mono, monospace)">Service: SSH, Nginx (80/443)</text>
  <!-- Garis -->
  <line x1="140" y1="95" x2="198" y2="95" stroke="var(--color-accent, #38bdf8)" stroke-width="1.8" marker-end="url(#topo-arrow)" />
  <line x1="410" y1="95" x2="488" y2="95" stroke="var(--color-accent, #38bdf8)" stroke-width="2" stroke-dasharray="5 3" marker-end="url(#topo-arrow)" marker-start="url(#topo-arrow)" />
  <text x="449" y="84" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="10" font-family="var(--font-mono, monospace)">OpenVPN</text>
  <text x="449" y="112" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">10.8.0.0/24</text>
  <text x="380" y="196" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="11" font-family="var(--font-sans, sans-serif)">Trafik publik masuk melalui eth0 VPS -&gt; diteruskan via tunnel OpenVPN -&gt; diproses Server Lokal</text>
</svg>

| Komponen | Interface Publik / LAN | Interface Tunnel (`tun0`) | Peran |
| :--- | :--- | :--- | :--- |
| **VPS** | `eth0` (`<IP_PUBLIK_VPS>`) | `10.8.0.1/24` | OpenVPN Server + DNAT Gateway |
| **Server Lokal** | `eth0` (`192.168.1.10`, gw `192.168.1.1`) | `10.8.0.2/24` | OpenVPN Client + Host Layanan (`22`, `80`, `443`) |

> **Catatan nama interface:** Cek nama interface asli di masing-masing server dengan `ip -br link` (bisa `eth0`, `ens3`, `enp1s0`, dll.) lalu sesuaikan perintah di bawah.

> **Peringatan sebelum meneruskan port 22:** Karena port `22` di VPS akan di-DNAT ke server lokal, pindahkan dulu port SSH manajemen VPS Anda (misalnya ke `2222` di `/etc/ssh/sshd_config`) dan pastikan Anda bisa login ke port baru tersebut sebelum menerapkan aturan `iptables` di VPS.

---

## 3. Konfigurasi di VPS (OpenVPN Server + DNAT)

### 3.1 Instalasi OpenVPN via Script `angristan/openvpn-install`

Alih-alih mengonfigurasi PKI `easy-rsa` dan `server.conf` dari nol, gunakan script [`angristan/openvpn-install`](https://github.com/angristan/openvpn-install) yang sudah menangani PKI, cipher modern, dan integrasi `systemd` di Debian secara otomatis.

Jalankan di **VPS**:

```bash
curl -O https://raw.githubusercontent.com/angristan/openvpn-install/master/openvpn-install.sh
chmod +x openvpn-install.sh
sudo ./openvpn-install.sh
```

Saat wizard interaktif berjalan, ikuti pilihan berikut:

1. **IP address**: pilih IP publik VPS (`eth0`).
2. **Port**: gunakan default `1194` (atau port lain sesuai kebutuhan).
3. **Protocol**: pilih `UDP` (disarankan untuk performa tunnel).
4. **DNS**: pilih resolver mana saja (nanti kita nonaktifkan *redirect gateway* untuk client server lokal).
5. **Compression & Encryption**: gunakan default bawaan script.
6. **Client name**: isi `local-server`, lalu pilih opsi passwordless (`1` — *Add a passwordless client*) agar server lokal bisa *auto-connect* saat boot tanpa input passphrase.

Setelah selesai, script akan membuat:
- Konfigurasi server di `/etc/openvpn/server.conf`
- File profil client siap pakai di `/root/local-server.ovpn` (atau direktori home user yang menjalankan `sudo`)
- Aturan firewall dasar OpenVPN di `/etc/iptables/add-openvpn-rules.sh` serta mengaktifkan `net.ipv4.ip_forward = 1`.

### 3.2 Penyesuaian `server.conf` dan Static IP Client (`ccd`)

Secara default, `angristan/openvpn-install` mendorong `redirect-gateway` agar seluruh trafik internet client lewat VPS. Untuk kasus server lokal ini, kita **tidak** ingin trafik internet reguler server lokal ikut lewat VPS. Selain itu, server lokal butuh IP tunnel statis (`10.8.0.2`) agar target `DNAT` tidak berubah.

Edit `/etc/openvpn/server.conf`:
1. Beri tanda `#` pada baris `push "redirect-gateway def1 bypass-dhcp"` (jika ada).
2. Tambahkan baris `client-config-dir /etc/openvpn/ccd` di bagian bawah file.

Buat direktori `ccd` dan tetapkan IP statis `10.8.0.2` untuk `local-server`:

```bash
sudo mkdir -p /etc/openvpn/ccd
echo "ifconfig-push 10.8.0.2 255.255.255.0" | sudo tee /etc/openvpn/ccd/local-server
```

Restart service OpenVPN dan pastikan interface `tun0` aktif di `10.8.0.1/24`:

```bash
sudo systemctl restart openvpn@server
ip -br addr show tun0
```

> **Catatan:** Jika nanti Anda ingin menambah atau mencabut sertifikat client lain, cukup jalankan ulang `sudo ./openvpn-install.sh`.

### 3.3 Verifikasi IP Forwarding di VPS

Script `angristan/openvpn-install` sudah mengaktifkan `ip_forward`, tetapi pastikan nilainya bernilai `1`:

```bash
sysctl net.ipv4.ip_forward
```

Jika hasilnya `0`, aktifkan permanen melalui `/etc/sysctl.d/99-openvpn-forward.conf`:

```bash
echo "net.ipv4.ip_forward = 1" | sudo tee /etc/sysctl.d/99-openvpn-forward.conf
sudo sysctl --system
```

### 3.4 Konfigurasi `iptables` (DNAT + FORWARD) di VPS

Terapkan aturan untuk meneruskan port `22`, `80`, dan `443` dari `eth0` ke `10.8.0.2`:

```bash
# 1. DNAT trafik masuk dari interface publik (eth0) ke IP tunnel server lokal (10.8.0.2)
sudo iptables -t nat -A PREROUTING -i eth0 -p tcp -m multiport --dports 22,80,443 -j DNAT --to-destination 10.8.0.2

# 2. Izinkan paket forward dari eth0 menuju tun0 untuk port tersebut
sudo iptables -A FORWARD -i eth0 -o tun0 -p tcp -d 10.8.0.2 -m multiport --dports 22,80,443 -m conntrack --ctstate NEW,ESTABLISHED,RELATED -j ACCEPT

# 3. Izinkan paket balasan dari tun0 kembali ke eth0
sudo iptables -A FORWARD -i tun0 -o eth0 -s 10.8.0.2 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
```

Jika kebijakan default chain `FORWARD` Anda adalah `DROP`, dua aturan `FORWARD` di atas memastikan hanya port `22`, `80`, dan `443` yang boleh lewat menuju `10.8.0.2`.

Agar aturan di atas ikut berjalan otomatis saat reboot bersama firewall bawaan script, tambahkan tiga perintah `iptables` tersebut (tanpa `sudo`) di bagian paling bawah `/etc/iptables/add-openvpn-rules.sh` (lalu jalankan ulang `sudo systemctl restart iptables-openvpn`), atau simpan dengan `iptables-persistent` jika Anda memakainya.

---

## 4. Konfigurasi di Server Lokal (OpenVPN Client + Policy Routing)

### 4.1 Instalasi Paket di Server Lokal

Jalankan di **Server Lokal**:

```bash
sudo apt update
sudo apt install -y openvpn iptables-persistent
```

### 4.2 Salin Profil `.ovpn` & Tambah Hook Policy Routing

Karena `angristan/openvpn-install` sudah membungkus `ca`, `cert`, `key`, dan `tls-crypt` langsung di dalam satu file `.ovpn`, Anda cukup menyalin file `/root/local-server.ovpn` dari VPS ke `/etc/openvpn/client/vps.conf` di server lokal:

```bash
sudo chmod 600 /etc/openvpn/client/vps.conf
```

Tambahkan baris berikut di bagian paling bawah `/etc/openvpn/client/vps.conf` (di atas blok `<ca>`) agar client mengabaikan *redirect-gateway* dan otomatis memasang *policy routing* saat tunnel aktif:

```ini
pull-filter ignore "redirect-gateway"
script-security 2
up /etc/openvpn/client/policy-route-up.sh
down /etc/openvpn/client/policy-route-down.sh
```

Opsi `up` dan `down` akan kita isi pada langkah berikutnya agar rute khusus otomatis terpasang setiap `tun0` aktif. Sebelum menyalakan service, siapkan dulu sysctl, tabel routing, dan script-nya.

### 4.3 Atur `rp_filter` (Reverse Path Filtering) di Server Lokal

Ini bagian yang sering terlewat: secara default, kernel Debian dapat menolak paket masuk di `tun0` jika *source IP*-nya (IP klien di internet) menurut tabel routing utama seharusnya datang dari gateway ISP (`eth0`). Setel `rp_filter` ke `2` (*loose mode*) agar kernel menerima paket tersebut.

Buat `/etc/sysctl.d/99-policy-routing.conf`:

```bash
cat <<'EOF' | sudo tee /etc/sysctl.d/99-policy-routing.conf
net.ipv4.conf.all.rp_filter = 2
net.ipv4.conf.default.rp_filter = 2
EOF
sudo sysctl --system
```

### 4.4 Buat Tabel Routing Khusus

Tambahkan tabel routing bernama `vpn_return` dengan ID `100` ke `/etc/iproute2/rt_tables`:

```bash
echo "100 vpn_return" | sudo tee -a /etc/iproute2/rt_tables
```

### 4.5 Buat Script `up` dan `down` untuk `ip route` & `ip rule`

Karena interface `tun0` baru ada setelah OpenVPN terhubung, aturan `ip route ... dev tun0` harus dipasang melalui hook `up` OpenVPN.

Buat `/etc/openvpn/client/policy-route-up.sh`:

```bash
#!/bin/bash
set -e

ip route replace 10.8.0.0/24 dev "$1" src 10.8.0.2 table vpn_return
ip route replace default via 10.8.0.1 dev "$1" table vpn_return

if ! ip rule show | grep -q "fwmark 0x1 lookup vpn_return"; then
  ip rule add fwmark 0x1 table vpn_return priority 100
fi
```

Buat `/etc/openvpn/client/policy-route-down.sh` untuk membersihkan rule saat tunnel turun:

```bash
#!/bin/bash

ip rule del fwmark 0x1 table vpn_return 2>/dev/null || true
ip route flush table vpn_return 2>/dev/null || true
```

Beri izin eksekusi pada kedua script:

```bash
sudo chmod +x /etc/openvpn/client/policy-route-up.sh /etc/openvpn/client/policy-route-down.sh
```

### 4.6 Konfigurasi `iptables` `CONNMARK` di Server Lokal

<svg viewBox="0 0 760 250" role="img" aria-label="Alur paket di dalam kernel Server Lokal menggunakan mangle PREROUTING CONNMARK set-mark, mangle OUTPUT CONNMARK restore-mark, dan ip rule menuju tabel vpn_return atau main" style="width:100%;height:auto;display:block;margin:1.5rem 0;border-radius:0.5rem;border:1px solid var(--color-border-subtle, #3f3f46);background:var(--color-surface-raised, #18181b);">
  <title>Alur CONNMARK dan Policy Routing di Kernel Server Lokal</title>
  <defs>
    <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-accent, #38bdf8)" />
    </marker>
    <marker id="flow-muted" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-fg-muted, #a1a1aa)" />
    </marker>
  </defs>
  <!-- Masuk tun0 -->
  <rect x="20" y="34" width="120" height="52" rx="6" fill="none" stroke="var(--color-accent, #38bdf8)" stroke-width="1.5" />
  <text x="80" y="56" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">Masuk: tun0</text>
  <text x="80" y="74" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">ctstate NEW</text>
  <!-- PREROUTING -->
  <rect x="176" y="34" width="184" height="52" rx="6" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="268" y="56" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="11" font-weight="600" font-family="var(--font-mono, monospace)">mangle PREROUTING</text>
  <text x="268" y="74" text-anchor="middle" fill="var(--color-accent, #38bdf8)" font-size="10" font-family="var(--font-mono, monospace)">CONNMARK --set-mark 0x1</text>
  <!-- Local Process -->
  <rect x="396" y="34" width="140" height="52" rx="6" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="466" y="56" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">Proses Lokal</text>
  <text x="466" y="74" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">SSH / Nginx</text>
  <!-- OUTPUT -->
  <rect x="572" y="34" width="168" height="52" rx="6" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="656" y="56" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="11" font-weight="600" font-family="var(--font-mono, monospace)">mangle OUTPUT</text>
  <text x="656" y="74" text-anchor="middle" fill="var(--color-accent, #38bdf8)" font-size="10" font-family="var(--font-mono, monospace)">CONNMARK --restore-mark</text>
  <!-- Routing Decision -->
  <rect x="466" y="138" width="180" height="54" rx="6" fill="none" stroke="var(--color-accent, #38bdf8)" stroke-width="1.5" />
  <text x="556" y="160" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="12" font-weight="600" font-family="var(--font-sans, sans-serif)">ip rule (Routing)</text>
  <text x="556" y="178" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">Cek fwmark paket keluar</text>
  <!-- Table vpn_return -->
  <rect x="176" y="124" width="220" height="44" rx="6" fill="none" stroke="#22c55e" stroke-width="1.5" />
  <text x="286" y="143" text-anchor="middle" fill="#22c55e" font-size="11" font-weight="600" font-family="var(--font-mono, monospace)">fwmark 0x1 -&gt; table vpn_return</text>
  <text x="286" y="159" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">Keluar via 10.8.0.1 (tun0)</text>
  <!-- Table main -->
  <rect x="176" y="182" width="220" height="44" rx="6" fill="none" stroke="var(--color-border-subtle, #52525b)" stroke-width="1.5" />
  <text x="286" y="201" text-anchor="middle" fill="var(--color-fg, #f4f4f5)" font-size="11" font-weight="600" font-family="var(--font-mono, monospace)">Tanpa mark -&gt; table main</text>
  <text x="286" y="217" text-anchor="middle" fill="var(--color-fg-muted, #a1a1aa)" font-size="10" font-family="var(--font-mono, monospace)">Keluar via 192.168.1.1 (eth0)</text>
  <!-- Arrows -->
  <line x1="140" y1="60" x2="174" y2="60" stroke="var(--color-accent, #38bdf8)" stroke-width="1.8" marker-end="url(#flow-arrow)" />
  <line x1="360" y1="60" x2="394" y2="60" stroke="var(--color-accent, #38bdf8)" stroke-width="1.8" marker-end="url(#flow-arrow)" />
  <line x1="536" y1="60" x2="570" y2="60" stroke="var(--color-accent, #38bdf8)" stroke-width="1.8" marker-end="url(#flow-arrow)" />
  <path d="M 656 86 L 656 165 L 648 165" fill="none" stroke="var(--color-accent, #38bdf8)" stroke-width="1.8" marker-end="url(#flow-arrow)" />
  <path d="M 466 155 L 430 155 L 430 146 L 398 146" fill="none" stroke="#22c55e" stroke-width="1.8" marker-end="url(#flow-arrow)" />
  <path d="M 466 175 L 430 175 L 430 204 L 398 204" fill="none" stroke="var(--color-fg-muted, #a1a1aa)" stroke-width="1.5" marker-end="url(#flow-muted)" />
</svg>

Aturan di tabel `mangle` bertugas melakukan dua hal:
1. Menandai koneksi baru yang masuk dari `tun0` dengan mark `0x1` (`CONNMARK --set-mark 0x1`).
2. Mengembalikan mark tersebut ke paket balasan yang keluar dari server lokal (`CONNMARK --restore-mark`) di chain `OUTPUT` (dan `PREROUTING` jika ada container/VM di belakang server lokal) supaya kernel membacanya melalui `ip rule fwmark 0x1`.

Jalankan perintah berikut di **Server Lokal**:

```bash
# 1. Tandai koneksi baru yang masuk lewat tun0
sudo iptables -t mangle -A PREROUTING -i tun0 -m conntrack --ctstate NEW -j CONNMARK --set-mark 0x1

# 2. Restore mark pada paket balasan yang dihasilkan proses lokal (SSH, Nginx, dll.)
sudo iptables -t mangle -A OUTPUT -m connmark --mark 0x1 -j CONNMARK --restore-mark

# 3. Opsional: restore mark jika server lokal meneruskan trafik ke container/VM lain
sudo iptables -t mangle -A PREROUTING ! -i tun0 -m connmark --mark 0x1 -j CONNMARK --restore-mark
```

Simpan aturan `iptables` agar persisten setelah reboot:

```bash
sudo netfilter-persistent save
```

### 4.7 Jalankan OpenVPN Client di Server Lokal

```bash
sudo systemctl enable --now openvpn-client@vps
```

Pastikan `tun0` mendapat IP `10.8.0.2/24` dan bisa ping ke `10.8.0.1`:

```bash
ip -br addr show tun0
ping -c 3 10.8.0.1
```

---

## 5. Verifikasi Langkah demi Langkah

Lakukan pengecekan berikut untuk memastikan seluruh jalur bekerja sesuai rencana.

### 5.1 Cek Policy Routing di Server Lokal

```bash
ip rule show
ip route show table vpn_return
```

Output yang diharapkan:

```text
0:      from all lookup local
100:    from all fwmark 0x1 lookup vpn_return
32766:  from all lookup main
32767:  from all lookup default
```

Dan isi `table vpn_return`:

```text
default via 10.8.0.1 dev tun0
10.8.0.0/24 dev tun0 scope link src 10.8.0.2
```

### 5.2 Cek Trafik Internet Normal Server Lokal

Pastikan trafik keluar reguler server lokal masih menggunakan gateway ISP lokal, bukan VPS:

```bash
ip route get 1.1.1.1
```

Harus menampilkan gateway ISP lokal (`via 192.168.1.1 dev eth0`), bukan `tun0`.

### 5.3 Uji Akses dari Luar & Pantau Counter

Dari jaringan luar (misal ponsel atau mesin lain di internet), uji akses ke IP publik VPS:

```bash
curl -I http://<IP_PUBLIK_VPS>
```

Sambil menguji, pantau paket di **Server Lokal**:

```bash
sudo tcpdump -ni tun0 port 80
```

Anda akan melihat paket `SYN` masuk dengan *source IP* asli klien di internet, dan paket `SYN-ACK` keluar kembali melalui `tun0` menuju IP klien tersebut.

Periksa juga counter paket pada aturan `iptables`:

```bash
# Di VPS
sudo iptables -t nat -L PREROUTING -n -v

# Di Server Lokal
sudo iptables -t mangle -L -n -v
```

Jika kolom `pkts` dan `bytes` terus bertambah pada rule `DNAT` di VPS serta `CONNMARK` di server lokal, sekaligus log Nginx/SSH di server lokal mencatat IP asli pengunjung, artinya konfigurasi sudah berjalan sempurna.
