# 🖨️ U1 Maker Hub

> [!WARNING]
> 🚧 **This project is vibe-coded.** It was built quickly, with heavy help from an AI coding assistant, for my own personal use with my own printer. Expect bugs, rough edges and missing checks. It works for me, but it has not been hardened or tested on other setups. I'm releasing it in case it helps other Snapmaker U1 owners, and I will keep improving it. Issues and pull requests are welcome.

**🌍 From MakerWorld to your Snapmaker U1 in a few taps. ✨**

U1 Maker Hub is a self-hosted web app that lets you browse MakerWorld, re-slice any model for the **Snapmaker U1** with tuned presets, and send it straight to the printer, from your phone or your desktop. 📱💻

<p align="center">
  <img src="docs/screenshots/explore.png" alt="Explore MakerWorld models" width="100%">
</p>

## 🤔 Why

MakerWorld has a huge library of models, but most of them come with Bambu Lab print profiles. Printing them on a Snapmaker U1 means downloading the 3MF, opening a slicer, swapping the printer, process and filament settings, mapping colours to toolheads, exporting the G-code and uploading it. U1 Maker Hub does all of that in one screen: pick a model, pick a preset, press **Print**.

## ✨ Features

### 🔎 Find models
- 🌐 **Explore:** search and trending models from MakerWorld, no account needed.
- ❤️ **Saved models:** keep favourites to print later.
- 📤 **Uploads:** bring your own STL or 3MF files.

### 🛠️ Prepare the print
- 💾 **Your defaults:** save the options you always use (for example 5% infill, no brim) in Settings, or with **Save as my defaults** on any model.
- 🎛️ **Tuned U1 presets:** Fast & clean, Standard, Optimal (0.16 mm) and Fine detail (0.12 mm). The Bambu settings in the 3MF are replaced with a complete U1 configuration; geometry, plates and colour painting are kept.
- 📄 **Your 3MF's own settings:** an uploaded 3MF starts with its layer height (on the closest U1 preset), infill, walls, brim, ironing, seam and first layer compensation. Every setting shows whether it comes from the file or was changed by you, with a one-click undo.
- 🧑‍🎓 **Beginner-friendly options:** supports, brim, first layer compensation (elephant foot), size and orientation, without slicer jargon.
- 📐 **Adaptive layer heights:** computed from the slope of the mesh, like OrcaSlicer's "Adaptive" button, because OrcaSlicer's command line ignores that setting.
- 🎨 **Multi-colour:** choose which of the U1's four toolheads prints each colour. More than four colours can share toolheads.
- 🧩 **Multi-model plates:** print several models and copies together. By default each model keeps its own U1 plate, shared only with its copies. Turn on **Reduce plate count** to pack the models on as few plates as possible. Remove any plate from the layout.
- ⏭️ **Print queue:** print every plate in order. When a plate is done, clear the bed and press **Continue** to start the next one. Skip any plate, even while the queue runs.
- 🎯 **Centred on the bed:** a model is always printed in the middle of the U1 plate, where the preview shows it, whatever printer its 3MF was made for. Packed plates are moved as close to the middle as the prime tower allows.
- 📏 **Auto bed leveling:** on by default, the U1 probes the area under the model before printing. You can turn it off in the print options. The firmware ignores the slicer's leveling command unless the app asks for it, so the app sets it before each print.
- 👀 **Preview:** 3D bed view before slicing and toolpath view after slicing, with print time, filament use and cost.

### 🚀 Print and monitor
- ⚡ **Slice, then send:** slices with OrcaSlicer so you can check time, filament and layers, then **Send to printer** uploads to the U1 through Moonraker, maps colours to toolheads and starts the print. Slicing alone never starts a print.
- 🔄 **Read toolheads from printer:** after a filament change, one button on the model or plate page reads what is loaded and saves it.
- 📷 **My printer:** live state, camera, temperatures, the four toolheads, pause, resume, cancel, speed, fan and light.
- 🌬️ **Top cover and enclosure cooling:** see the enclosure temperature, and set the top cover's exhaust and inner fans. A closed enclosure heats up on long prints, and PLA then softens in the nozzle and clogs it. So prints sent from the app that are long and big (by default more than 1 hour and 50 g) run with the exhaust fan on, and the printer speeds the fan up above a target temperature (32 °C by default). You can change all of this on the printer page. ABS, ASA, PC and nylon prints are skipped.
- 🔌 **Printer power (optional):** turn the printer's smart plug on and off through Home Assistant. Turning off is blocked while a print is running.
- 📲 **Installable PWA:** mobile-first layout, add it to your phone's home screen.

## 📸 Screenshots

| Model page: profile, U1 preset and options | Printer: toolheads, camera and live controls |
|---|---|
| ![Model page](docs/screenshots/model.png) | ![Printer page](docs/screenshots/printer.png) |

| Settings | On your phone |
|---|---|
| ![Settings page](docs/screenshots/settings.png) | <img src="docs/screenshots/mobile-explore.png" alt="Explore on a phone" width="32%"> <img src="docs/screenshots/mobile-model.png" alt="Model page on a phone" width="32%"> <img src="docs/screenshots/mobile-printer.png" alt="Printer page on a phone" width="32%"> |

## 📋 Requirements

- 🧠 **OrcaSlicer 2.4 or newer.** On macOS: `brew install --cask orcaslicer`. On Linux, see `deploy/setup-lxc.sh`. Snapmaker Orca's command line crashes on recent Bambu files, so it is not used.
- 🟢 **Node 20 or newer**, and pnpm.
- 👤 **A Bambu Lab account** to download files. Search works without one.
- 🖨️ **A Snapmaker U1** on the same network. Its Moonraker API must accept this computer; see Troubleshooting.

## ⚡ Quick start

```bash
pnpm install
pnpm dev            # http://localhost:3000
```

Then open **Settings**:

1. Log in with your Bambu account. Email and password work, plus an emailed or authenticator code. You can also paste the `token` cookie from makerworld.com.
2. Enter the printer address, for example `192.168.1.42`, and press **Test & save**.
3. Set what is loaded in T1 to T4, or press **Read from printer**.
4. Optional: set your Home Assistant address, the plug's entity id and a long-lived access token to get a power button.

🧪 To work without the printer, run a fake U1 and use `localhost:7125` as the printer address:

```bash
pnpm mock-printer
```

## 🐳 Docker

The image bundles OrcaSlicer, so Docker is all you need. `docker-compose.yml` pulls the prebuilt image from `ghcr.io/acherifi/u1-maker-hub`:

```bash
docker compose up -d              # http://<host>:3000
docker compose logs -f
```

To build the image from your checkout instead (for example to pick another OrcaSlicer release with `ORCA_VERSION` in `docker-compose.build.yml`):

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Settings, the Bambu token, favourites, downloads and jobs are kept in the `u1-data` volume.

### 🐋 Portainer

1. **Stacks → Add stack**, name it `u1-maker-hub`.
2. Choose **Web editor** and paste `docker-compose.yml` as-is. Nothing is built, the image is pulled.
3. **Deploy the stack**, then open `http://<host>:3000`.

Use a standalone Docker environment, not Swarm: Swarm ignores `init` and the build file. If you deploy from the Git repository instead of the web editor, keep the compose path as `docker-compose.yml`; building inside Portainer is not needed.

⚠️ The image is `linux/amd64` only, because OrcaSlicer publishes no ARM Linux build. It runs on ARM hosts (Apple Silicon, Raspberry Pi) through emulation, but slicing becomes several times slower; an x86_64 machine is strongly recommended.

### 📊 Resources

Slicing is the only heavy part; the web app itself idles at about 140 MB. OrcaSlicer runs once per plate, one plate after the other, so peaks don't add up.

| | Minimum | Recommended |
|---|---|---|
| 🧮 CPU | 1 core | 2 to 4 cores. OrcaSlicer is multi-threaded: more cores mean faster slicing, not more capacity |
| 🧠 RAM | 2 GB | **3 GB** (the compose default), plus some swap on the host. A 5-colour model peaks at about 600 MB; a large vase-mode model peaks at 1.6 GB on Fast and 2.7 GB on Fine detail |
| 💾 Disk | 3 GB | 10 GB. The image is about 600 MB to download and 1.7 GB on disk; downloads and jobs grow over time in the `u1-data` volume, clean it up now and then |

💥 If the slicer hits the memory limit, the kernel kills it and the print fails with a slicing error: raise `memory` in `docker-compose.yml` or pick a faster preset. With less than 2 GB, keep to small models on Fast.

## 🏠 Self-hosting without Docker

The app is meant to run on a small always-on machine on your home network. `deploy/` has scripts for an Ubuntu 24.04 server or LXC container:

1. Provision it once (Node 22, OrcaSlicer and its libraries, a service user and a systemd unit):

   ```bash
   ssh root@<server-ip> 'bash -s' < deploy/setup-lxc.sh
   ```

2. Deploy or update the app (rsync, install, build, restart, health check):

   ```bash
   DEPLOY_HOST=root@<server-ip> deploy/deploy.sh
   ```

3. Open `http://<server-ip>:3000` and configure it in **Settings**.

Data lives in `/var/lib/u1-maker-hub` on the server. Give it about 3 GB of RAM: slicer memory depends on the model, and a large model on Fine detail can peak around 2.7 GB.

> [!CAUTION]
> 🔒 The app has **no login of its own** and stores your Bambu token. Do not expose it directly to the internet. Keep it on your LAN, or put it behind a VPN or an authenticating reverse proxy.

## ⚙️ How it works

| Step | What happens |
|---|---|
| 🔎 Search and model pages | `api.bambulab.com` search and design endpoints, no auth |
| ⬇️ Download | `design-service/instance/{id}/f3mf` with your Bambu token, then the signed CDN link |
| 🔁 Preset swap | OrcaSlicer exports a full U1 config (machine, process, filaments) that replaces `Metadata/project_settings.config` in the 3MF |
| 📐 Adaptive layers | Optional. The app computes the height profile from the mesh and writes it to `Metadata/layer_heights_profile.txt` in the 3MF |
| 🔪 Slice | `OrcaSlicer --load-settings … --load-filaments … --slice N` |
| 📡 Send | Moonraker upload, then `SET_PRINT_EXTRUDER_MAP` per colour, then start |

Model colour N is printed as logical tool T(N-1), and the U1 firmware maps it to the toolhead you chose.

Local data lives in `./data`, which git ignores: the token in `settings.json` with mode 600, downloads, and jobs. The Bambu token is only sent to `api.bambulab.com`.

## 🩺 Troubleshooting

- 🔑 **"Downloading needs your Bambu account"**: log in on the Settings page. Logins last about 90 days.
- 🤖 **Captcha or rate limit**: Bambu sometimes challenges new devices. Open makerworld.com in your browser, then retry later.
- 🚫 **Printer 401**: your network is not in Moonraker's `trusted_clients`. The stock config trusts 10.x, 172.16 to 31.x and 192.x.
- 📷 **Camera**: stock firmware has no video stream. The camera rewrites a 1080p photo about 3.5 times a second after a wake call, which the app sends while you watch. Smooth video needs the community Extended Firmware.

## ⚠️ Caveats

- MakerWorld has no public API. The endpoints used here are reverse-engineered and can break at any time.
- MakerWorld's terms (section 9) forbid automated access. Keep this a personal, single-user tool, and respect each model's license.
- This project is not affiliated with Bambu Lab, MakerWorld, Snapmaker or OrcaSlicer.

## 🎨 Design

The original screen designs (Claude Design canvas source) are in `docs/design/`.

## 📄 License

[MIT](LICENSE)
