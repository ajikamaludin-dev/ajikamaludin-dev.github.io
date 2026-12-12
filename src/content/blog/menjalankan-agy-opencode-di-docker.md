---
title: "Menjalankan Agy dan OpenCode CLI di Docker dengan Akses Project"
description: "Panduan isolasi coding agent agy CLI dan opencode CLI di dalam Docker container sambil tetap mengakses direktori project lokal dengan aman."
pubDate: 2026-12-12
tags: [docker, ai, agentic-dev, cli, devops, security]
draft: false
---

Memberi coding agent akses penuh ke terminal lokal berarti memberi izin pada AI untuk menjalankan `rm`, menginstal package global, atau membaca direktori sensitif seperti `~/.ssh` dan `~/.aws`. Membungkus **Antigravity CLI (`agy`)** dan **OpenCode CLI (`opencode`)** di dalam Docker container membatasi ruang gerak perintah shell agent hanya pada satu folder project yang di-*mount*.

---

## 1. Masalah yang Diselesaikan Container

Saat menjalankan agent secara otonom di host lokal, ada dua risiko praktis:

1. **Blast radius perintah shell**: satu perintah `bash` yang keliru dari agent bisa memodifikasi file di luar repo atau mengotori environment runtime di host.
2. **Bentrok dependency**: proyek yang berbeda sering butuh versi Node, Bun, Python, atau toolchain berbeda.

Dengan container, agent tetap bisa membaca dan mengedit kode di direktori project via *bind mount*, sementara seluruh eksekusi shell terkurung di dalam filesystem container yang bisa dibuang kapan saja.

---

## 2. Dua Cara Menjalankan: One-Shot vs Custom `Dockerfile`

Keduanya (`agy` dan `opencode`) didistribusikan sebagai binary Linux standalone yang *dynamically linked* ke `glibc` (`/lib64/ld-linux-x86-64.so.2`). Jangan pakai `alpine` (yang memakai `musl`) karena binary akan gagal dijalankan. Gunakan base image berbasis Debian atau Ubuntu seperti `debian:bookworm-slim`.

### Opsi 1: One-Shot `docker run` (Tanpa Build Image)

Jika `agy` dan `opencode` sudah terpasang di host Linux (umumnya di `~/.local/bin/agy` dan `~/.opencode/bin/opencode`), Anda tidak perlu membuat `Dockerfile` sama sekali. Mount binary host secara *read-only* (`:ro`) langsung ke `debian:bookworm-slim`:

```bash
mkdir -p ~/Documents/xxx-agy

docker run --rm -it --name agy-sandbox \
  --user "$(id -u):$(id -g)" \
  -e HOME=/agy-home \
  -v "$HOME/Documents/xxx-agy:/agy-home" \
  -v "$HOME/.local/bin/agy:/usr/local/bin/agy:ro" \
  -v "$HOME/.opencode/bin/opencode:/usr/local/bin/opencode:ro" \
  -v /etc/ssl/certs:/etc/ssl/certs:ro \
  -v "$(pwd):/workspace" \
  -w /workspace \
  debian:bookworm-slim \
  agy
```

Untuk menjalankan OpenCode CLI dengan perintah one-shot yang sama, cukup ganti `agy` di baris terakhir menjadi `opencode`.

Catatan penting untuk pola one-shot:
- **`-v /etc/ssl/certs:/etc/ssl/certs:ro` wajib ada**: `debian:bookworm-slim` tidak membawa paket `ca-certificates` secara bawaan. Tanpa mount ini, request HTTPS dari `agy` atau `opencode` ke API LLM akan gagal verifikasi sertifikat TLS.
- **Named volume vs bind mount untuk `HOME`**: Anda bisa memakai named volume seperti `-v agy-isolated-home:/agy-home` jika tidak peduli lokasi foldernya di host, atau bind mount seperti `~/Documents/xxx-agy:/agy-home` agar mudah diakses/dihapus manual. Jika memakai `--user "$(id -u):$(id -g)"`, bind mount folder host yang sudah dibuat dengan `mkdir -p` lebih aman karena named volume baru milik Docker dibuat dengan kepemilikan `root`.
- **Keterbatasan one-shot**: `debian:bookworm-slim` polos tidak memiliki `git`, `ripgrep`, `curl`, atau runtime seperti `bun`/`node`. Pola ini cocok jika agent hanya butuh membaca/mengedit file dan berinteraksi dengan API. Jika agent perlu menjalankan test suite, `git`, atau toolchain build di dalam container, gunakan custom `Dockerfile` di bawah.

#### Bagaimana Jika Binary Belum Ada di Host?

Jika `agy` dan `opencode` belum terpasang di host dan Anda tetap tidak ingin membuat `Dockerfile`, manfaatkan folder custom home (`~/Documents/xxx-agy`) untuk menyimpan binary-nya secara persisten:

1. **Install sekali saja ke dalam `~/Documents/xxx-agy`** menggunakan image yang sudah membawa `curl` dan `ca-certificates` (misalnya `buildpack-deps:bookworm-curl`):

```bash
mkdir -p ~/Documents/xxx-agy

docker run --rm -it \
  --user "$(id -u):$(id -g)" \
  -e HOME=/agy-home \
  -v "$HOME/Documents/xxx-agy:/agy-home" \
  buildpack-deps:bookworm-curl \
  bash -c 'curl -fsSL https://antigravity.google/cli/install.sh | bash && curl -fsSL https://opencode.ai/v2/install | bash'
```

2. **Jalankan one-shot seperti biasa** dengan `debian:bookworm-slim` (cukup tambahkan `PATH` ke `/agy-home/.local/bin` dan `/agy-home/.opencode/bin`):

```bash
docker run --rm -it --name agy-sandbox \
  --user "$(id -u):$(id -g)" \
  -e HOME=/agy-home \
  -e PATH="/agy-home/.local/bin:/agy-home/.opencode/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
  -v "$HOME/Documents/xxx-agy:/agy-home" \
  -v /etc/ssl/certs:/etc/ssl/certs:ro \
  -v "$(pwd):/workspace" \
  -w /workspace \
  debian:bookworm-slim \
  agy
```

Dengan cara ini, host Anda tetap bersih tanpa binary `agy` atau `opencode` terpasang di luar container, dan Anda tidak perlu mengunduh ulang setiap kali menjalankan container.

### Opsi 2: Custom `Dockerfile` (Environment Lengkap)

Simpan `Dockerfile` berikut di folder khusus, misalnya `~/docker/ai-sandbox/Dockerfile`:

```dockerfile
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    git \
    ripgrep \
    unzip \
    && rm -rf /var/lib/apt/lists/*

# Buat non-root user default agar UID/GID fleksibel saat runtime
ARG USER_UID=1000
ARG USER_GID=1000

RUN groupadd --gid ${USER_GID} dev \
    && useradd --uid ${USER_UID} --gid ${USER_GID} -m -s /bin/bash dev

USER dev
WORKDIR /home/dev

# Install Antigravity CLI (agy) & OpenCode CLI (opencode)
RUN curl -fsSL https://antigravity.google/cli/install.sh | bash \
    && curl -fsSL https://opencode.ai/v2/install | bash

ENV PATH="/home/dev/.local/bin:/home/dev/.opencode/bin:${PATH}"

WORKDIR /workspace
CMD ["bash"]
```

Build image tersebut:

```bash
docker build \
  --build-arg USER_UID=$(id -u) \
  --build-arg USER_GID=$(id -g) \
  -t ai-cli-sandbox:latest \
  ~/docker/ai-sandbox
```

Penyesuaian `USER_UID` dan `USER_GID` saat build penting agar user `dev` di dalam container memiliki UID/GID yang sama persis dengan user di host Linux Anda.

---

## 3. Mount Project & Menjaga Kepemilikan File

Jika container dijalankan sebagai `root`, setiap file baru atau hasil editan `agy` dan `opencode` di folder project akan berubah kepemilikannya menjadi `root:root` di host. Editor di host akan gagal menyimpan file karena masalah permission.

Solusinya, jalankan container dengan flag `--user $(id -u):$(id -g)` dan arahkan `HOME` ke `/home/dev`:

```bash
docker run --rm -it \
  --user "$(id -u):$(id -g)" \
  -e HOME=/home/dev \
  -v "$(pwd):/workspace" \
  -w /workspace \
  ai-cli-sandbox:latest \
  agy
```

Untuk menjalankan OpenCode CLI pada project yang sama, cukup ganti perintah akhir menjadi `opencode`:

```bash
docker run --rm -it \
  --user "$(id -u):$(id -g)" \
  -e HOME=/home/dev \
  -v "$(pwd):/workspace" \
  -w /workspace \
  ai-cli-sandbox:latest \
  opencode
```

Penjelasan flag penting:
- `--rm`: otomatis menghapus container setelah sesi selesai agar tidak menumpuk di `docker ps -a`.
- `-it`: wajib agar antarmuka TUI/REPL interaktif dari `agy` dan `opencode` berjalan normal.
- `-v "$(pwd):/workspace" -w /workspace`: memetakan direktori project aktif ke `/workspace` di dalam container dan menjadikannya working directory.
- `--user "$(id -u):$(id -g)"`: memastikan file yang dibuat agent di `/workspace` tetap dimiliki oleh user host.

---

## 4. Custom Home untuk Config Agent yang Persisten

Karena container dijalankan dengan `--rm`, seluruh state, history percakapan, dan konfigurasi agent di `/home/dev` akan hilang saat sesi berakhir. Namun Anda tidak harus me-mount folder default `~/.gemini` atau `~/.config/opencode` dari host.

Cukup arahkan `HOME` container (`/home/dev`) ke folder khusus di host, misalnya `~/Documents/xxx-agy`:

```bash
mkdir -p ~/Documents/xxx-agy
```

> **Penting:** Buat folder di host dengan `mkdir -p` sebelum menjalankan `docker run`. Jika folder belum ada, Docker daemon bisa membuatnya otomatis dengan kepemilikan `root`, sehingga proses container yang berjalan dengan `--user $(id -u):$(id -g)` gagal menulis config.

Lalu tambahkan bind mount folder tersebut ke `/home/dev`:

```bash
docker run --rm -it \
  --user "$(id -u):$(id -g)" \
  -e HOME=/home/dev \
  -v "$HOME/Documents/xxx-agy:/home/dev" \
  -v "$(pwd):/workspace" \
  -w /workspace \
  ai-cli-sandbox:latest \
  agy
```

Dengan pola ini:
- Config dan cache default di `~/.gemini` atau `~/.config/opencode` pada host tetap terpisah dan tidak tersentuh.
- Anda bisa memisahkan profil/state agent per workspace atau kebutuhan (misalnya `~/Documents/work-agy`, `~/Documents/personal-agy`) cukup dengan mengganti path folder di host.

---

## 5. Konfigurasi `docker-compose.yml` & Wrapper Shell

Agar tidak mengetik flag panjang setiap kali membuka terminal project, buat file `docker-compose.yml` atau wrapper function di `~/.bashrc` / `~/.zshrc`.

### Opsi A: Wrapper Function di Shell (Paling Praktis)

Tambahkan dua fungsi ini ke `~/.bashrc` atau `~/.zshrc`:

```bash
agy-box() {
  local agent_home="${AGENT_HOME:-$HOME/Documents/xxx-agy}"
  mkdir -p "$agent_home"

  docker run --rm -it \
    --user "$(id -u):$(id -g)" \
    -e HOME=/home/dev \
    --add-host=host.docker.internal:host-gateway \
    -v "$agent_home:/home/dev" \
    -v "$(pwd):/workspace" \
    -w /workspace \
    ai-cli-sandbox:latest \
    agy "$@"
}

opencode-box() {
  local agent_home="${AGENT_HOME:-$HOME/Documents/xxx-agy}"
  mkdir -p "$agent_home"

  docker run --rm -it \
    --user "$(id -u):$(id -g)" \
    -e HOME=/home/dev \
    --add-host=host.docker.internal:host-gateway \
    -v "$agent_home:/home/dev" \
    -v "$(pwd):/workspace" \
    -w /workspace \
    ai-cli-sandbox:latest \
    opencode "$@"
}
```

Flag `--add-host=host.docker.internal:host-gateway` ditambahkan jika Anda menjalankan proxy LLM lokal atau server Ollama di host dan perlu mengaksesnya dari dalam container lewat `http://host.docker.internal:<port>`.

Setelah `source ~/.bashrc`, Anda cukup masuk ke folder project mana saja dan panggil:

```bash
cd ~/projects/my-app
agy-box
```

### Opsi B: `compose.yaml` per Project

Jika project butuh environment konsisten untuk tim, simpan `compose.yaml` di root repo (atau di luar repo agar tidak ikut ter-commit):

```yaml
services:
  agent:
    image: ai-cli-sandbox:latest
    stdin_open: true
    tty: true
    user: "${UID:-1000}:${GID:-1000}"
    environment:
      - HOME=/home/dev
    extra_hosts:
      - "host.docker.internal:host-gateway"
    volumes:
      - ${AGENT_HOME:-$HOME/Documents/xxx-agy}:/home/dev
      - .:/workspace
    working_dir: /workspace
```

Jalankan dengan:

```bash
UID=$(id -u) GID=$(id -g) docker compose run --rm agent agy
# atau
UID=$(id -u) GID=$(id -g) docker compose run --rm agent opencode
```

---

## 6. Batasan Keamanan yang Perlu Diingat

Container membatasi akses agent terhadap sistem host (`~/.ssh`, `/etc`, atau project lain), tetapi karena direktori project di-*mount* secara *read-write* (`:/workspace`), agent tetap bisa menghapus atau mengubah isi project tersebut.

Biasakan dua langkah ini sebelum membiarkan agent bekerja di dalam container:
- Pastikan working tree Git bersih (`git status`) sebelum memulai sesi agar semua perubahan bisa ditinjau lewat `git diff` dan di-rollback dengan mudah.
- Untuk eksperimen besar, buat branch atau `git worktree` terpisah lalu *mount* hanya folder worktree tersebut ke `/workspace`.
