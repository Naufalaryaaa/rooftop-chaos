# Rooftop Sumo — Catatan Lanjutan (Handoff)

Catatan ini untuk melanjutkan development. Isinya status terakhir, struktur kode, dan hal yang belum beres.

## Cara Jalanin

```powershell
cd X:\SOLOPROJECT\rooftop-sumo
npm install
npm run dev        # buka http://localhost:5173
npm run build      # tsc --noEmit && vite build
```

> Jalankan `npm run dev` di terminal kamu sendiri. Kalau dijalankan dari agent, dev server bisa ikut mati saat sesi agent di-reset (ini penyebab "kok gak bisa dibuka" sebelumnya).

## Tech Stack

- **Three.js** (render), **Rapier3D WASM** `@dimforge/rapier3d-compat` (fisika), **TypeScript** + **Vite**
- **Blender 5.3** (skrip Python di `blender/`) untuk generate model `.glb`
- **Web Audio API** untuk semua suara (prosedural, tanpa file audio)

## Struktur Kode

| File | Isi |
|---|---|
| `src/main.ts` | Bootstrap: init Rapier, load aset, buat `GameEngine` + `Hud` |
| `src/types.ts` | Semua tipe & preset: kelenturan, mode, kesulitan, power-up, warna mawashi, snapshot HUD |
| `src/game/GameEngine.ts` | Loop utama (fixed step 60 Hz + interpolasi), input, deteksi pukulan/dash/lempar, grab & carry, mode game, countdown, pause, power-up, event chaos, kamera |
| `src/game/RagdollFighter.ts` | Ragdoll aktif 7 body (pelvis, torso, head, 2 lengan, 2 kaki), PD spring, state machine pukulan/parry/ultimate, skinning 19 bone, ekspresi wajah, efek kena pukul |
| `src/physics/pdController.ts` | Semi-implicit angular PD spring (stabil, tanpa getar 30 Hz) + clamp kecepatan |
| `src/game/BotAI.ts` | AI bot: kejar lawan, combo, haymaker, peluk-angkat-lempar, hindari tepi, rebut power-up |
| `src/game/Arena.ts` | Rooftop dari `apartment_rooftop.glb`, collider statis, power-up jatuh, angin topan, tong meledak |
| `src/game/AssetLoader.ts` | Load `.glb`, styling material, merge geometry statis (hemat draw call) |
| `src/game/Particles.ts` | Pool partikel: impact starburst, shockwave, keringat, debu, parry, konfeti |
| `src/game/ProceduralTextures.ts` | Tekstur canvas: beton, ring dohyo, tenun mawashi, dll |
| `src/audio/SoundEngine.ts` | Semua SFX prosedural (tamparan, thud, taiko, parry, ledakan, angin, countdown) |
| `src/ui/Hud.ts` + `src/style.css` | Menu awal, pause, HUD kartu pegulat, pop-up komik, vignette, kill-feed, ringkasan ronde |

### Model & Skrip Blender

| Model (`public/models/`) | Skrip (`blender/`) | Dipakai? |
|---|---|---|
| `sumo_fighter.glb` | `build_sumo_fighter.py` | **Ya** (karakter utama) |
| `apartment_rooftop.glb` | `build_realistic_rooftop.py` | **Ya** (arena) |
| `human_fighter.glb` | `build_human_fighter.py` | Tidak (versi lama) |
| `shiba_hero.glb` | `build_shiba_hero.py` | Tidak (versi lama) |
| `rooftop_apartment_pack.glb` | `build_rooftop_pack.py` | Tidak (versi lama) |

Regenerate model:

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python blender\build_sumo_fighter.py
```

## Kontrol

| Tombol | Aksi |
|---|---|
| `WASD` / panah | Gerak |
| Klik kiri / `J` | Pukul (combo 3: harite → uppercut → tsuppari). Tahan = haymaker |
| Klik kanan / `E` / `K` | Tahan untuk peluk, lalu angkat ke atas kepala |
| Klik kiri / `J` / `SPACE` (saat peluk/angkat) | Lempar |
| `F` | Tahan = tangkis. Tap pas kena serang = perfect parry |
| `Q` / `X` / klik tengah | Ultimate Gempa Shiko (butuh Rage 100%) |
| `Shift` / `C` | Lompat (serang di udara = belly-flop dive) |
| `SPACE` | Tahan lalu lepas = dash tachiai |
| `ESC` | Pause |
| `R` | Reset ronde |

## Fitur yang Sudah Ada

- Mode: Turnamen (3 win), Survival (rekor KO streak di localStorage), Duel 1v1
- Kesulitan bot: Santai / Seru / Ganas, pilih 5 warna mawashi
- Kelenturan default: **Karet Gila!**
- Power-up jatuh: Onigiri Raksasa, Cabai Pedas, Semangat Taiko, Perisai Baja
- Event: Angin Topan, Tong Meledak, Sudden Death
- Efek kena pukul: flash kulit, jiggle, ekspresi `>_<`, pop-up komik, hitstop (hanya saat player terlibat), FOV kick, vignette merah
- Bunderan di bawah karakter sudah dihapus

## Belum Beres / Ide Lanjutan

- [ ] **Playtest ulang fitur dari commit terakhir** (mode, parry, ultimate, power-up, event). Build lolos, tapi belum sempat dites lengkap di browser.
- [ ] Gerakan masih sempat dikeluhkan patah-patah. Kalau masih terasa, cek dulu: tuning PD spring di `types.ts` (`FLOPPINESS_PRESETS`), interpolasi di `RagdollFighter.syncVisuals`, dan frame pacing di `GameEngine.loop`.
- [ ] Bundle JS ±5 MB (Rapier WASM inline). Bisa di-code-split atau pakai `@dimforge/rapier3d` non-compat.
- [ ] `RagdollFighter.ts` (±127 KB) dan `GameEngine.ts` (±70 KB) terlalu besar. Kandidat dipecah: animasi/pose, combat, grab system, game modes.
- [ ] Hapus model & skrip Blender lama yang tidak dipakai (lihat tabel di atas).
- [ ] Multiplayer online (PeerJS/WebRTC, host-authoritative), belum dimulai.
- [ ] Deploy ke Vercel.
