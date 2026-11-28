<a id="readme-top"></a>

<p align="center">
  <img src="app/public/icons/icon-512.png" alt="Gofannon" width="128">
</p>

<h1 align="center">Gofannon</h1>

<p align="center">
  <b>3D electronics simulator in the browser · Simulador de electrónica en 3D en el navegador</b>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue" alt="License"></a>
  <img src="https://img.shields.io/badge/version-1.0.0-green" alt="Version 1.0.0">
  <img src="https://img.shields.io/badge/Docker-x86__64%20%7C%20ARM64-2496ED?logo=docker&logoColor=white" alt="Docker">
</p>

<p align="center">
  <b><a href="#english">🇬🇧 English</a></b> &nbsp;·&nbsp; <b><a href="#español">🇪🇸 Español</a></b>
</p>

<p align="center">
  📘 <a href="Installation-guide.pdf">Installation guide</a> · <a href="Usage-guide.pdf">Usage guide</a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  📗 <a href="Guia-de-instalacion.pdf">Guía de instalación</a> · <a href="Guia-de-uso.pdf">Guía de uso</a>
</p>

<p align="center">
  Build circuits on a breadboard, wire them to an Arduino, a Raspberry Pi Pico or an ESP32,<br>
  write the program and watch it work as if it were real.<br><br>
  <i>Monta circuitos en una protoboard, cabléalos a un Arduino, una Raspberry Pi Pico o un ESP32,<br>
  escribe el programa y mira cómo funciona, como si fuera de verdad.</i>
</p>

---

# English

*Gofannon is the smith god of Welsh mythology, master of craftsmen.*

Gofannon runs on your own computer, server or NAS with Docker and is used from the browser. There are no compilers or anything else to install. You build the circuit on a 3D breadboard, program it in the Arduino language, and the simulation computes real voltages and currents. Displays show what your code draws, buzzers make sound and, if you get something wrong, LEDs burn out just like in real life.

Optionally, you can **link your Claude account**. That gives you an electronics assistant that **creates new parts from their datasheets** (including PDFs you upload), suggests code and projects, and answers questions.

> 📘 **Full guides in English (PDF, with screenshots):** [Installation guide](Installation-guide.pdf) · [Usage guide](Usage-guide.pdf)

> **About the interface:** the web interface is in Spanish. In this guide, button and menu names are written exactly as they appear on screen, with an English translation in brackets the first time they appear.

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [First access](#first-access)
- [Linking your Claude account](#linking-your-claude-account)
- [How to use it](#how-to-use-it)
- [Claude chat: parts from datasheets, code and questions](#claude-chat-parts-from-datasheets-code-and-questions)
- [Pico and ESP32 from another computer (HTTPS)](#pico-and-esp32-from-another-computer-https)
- [Access from outside your home](#access-from-outside-your-home)
- [Configuration](#configuration)
- [Maintenance](#maintenance)
- [Troubleshooting](#troubleshooting)
- [What is not simulated](#what-is-not-simulated)
- [Documentation](#documentation)
- [License](#license)

---

## Features

**Simulator**
- **3D breadboards:** mini, half, full or custom size, up to 6 at once.
- **Main boards:** Arduino Uno and Nano, Raspberry Pi Pico, ESP32 DevKitC, ESP32-S3 AMOLED 1.75", Raspberry Pi 4/5 header and a bench power supply.
- **Over 240 parts** with a 3D model and behaviour based on their datasheet: passives, LEDs and displays, transistors and MOSFETs, ICs (555, op-amps, 74HC/CD4000 logic, ATtiny85…), sensors, OLED/TFT/e-paper/LCD displays, RFID, GPS and radio modules, motors, servos, relays and more.
- **Real electrical simulation:** live voltages, currents and power. It warns when datasheet limits are exceeded: LEDs and resistors that burn out, pins sourcing too much current, short circuits, and 3.3 V pins receiving 5 V.
- **Real Arduino libraries**, also on the Pico and ESP32. The common ones come preinstalled and you can add any other from the library manager.
- **Your own firmware on the ESP32-S3 AMOLED:** upload your Arduino project as a `.zip` and it is fully emulated, with touchscreen, buttons, SD card, RTC, battery and audio.

**Editing and documentation**
- **Everything can be moved at any time,** even while the simulation is running: parts, wire ends, breadboards with everything on them, and the main board.
- **Beginner mode:** shows what each hole is connected to and warns about typical mistakes (reversed LED, reversed electrolytic capacitor…).
- **2D view:** breadboard from above, schematic with voltages, inline view and net labels. Exports to SVG or PNG.
- **Project sheet:** bill of materials, assembly, schematic, connections, power consumption, warnings and code. Print it, save it as PDF or export it to Markdown.
- **Serial monitor,** undo and redo, and projects saved on the server.

**Claude chat** (optional)
- **Creates new parts** from their datasheet, which it looks up online or that you **attach as a PDF or image**.
- **Writes code and projects,** which you send to the editor with one click.
- **Answers questions** about electronics and your circuit.
- **Each installation links its own Claude account** from the web interface. No API key needed.

**Installation**
- Installers for **Windows, macOS, Linux, Raspberry Pi and NAS**, with an automatically generated username and password.
- Docker image for **x86_64 and ARM64**.

## Requirements

| | Minimum | Recommended |
|---|---|---|
| **CPU** | 64-bit (x86_64 or ARM64) | 4 cores |
| **Free memory** | 2 GB | 4 GB |
| **Free disk** | 4 GB | 6 GB |
| **Browser** | Recent Chrome, Edge or Firefox | Chrome or Edge |
| **Internet** | During installation and for the Claude chat | |
| **Software** | [Docker](https://docs.docker.com/get-docker/) (Docker Desktop on Windows and macOS) | |

The simulation runs in each user's browser, so the server can be modest. What it works hardest at is compiling code: a couple of seconds each time.

> ARM64 (Raspberry Pi 4/5, Apple Silicon Macs) is supported, but it has mostly been tested on x86_64.

## Installation

Get the project in one of these ways:

- **With Git:**
  ```bash
  git clone https://github.com/Gredix42/Gofannon.git
  cd Gofannon
  ```
- **Without Git:** download the `.zip` of the latest version from [Releases](https://github.com/Gredix42/Gofannon/releases), or use the green **Code → Download ZIP** button, and unzip it.

The first installation takes **between 5 and 20 minutes**, because it downloads the compilers. When it finishes, the installer shows the web address, username and password.

### Windows

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) with the default options (keep **WSL 2** ticked), restart if asked, and open it. Wait until it shows **Engine running** in green.
2. In the project folder, right-click `install.ps1` → **Run with PowerShell**.
3. When it finishes, the browser opens. Log in with the username and password shown in the window.

If Windows blocks the script, open PowerShell in the folder and type:
```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

> Docker Desktop must be running for the web app to work. In its settings you can enable *Start Docker Desktop when you sign in*.

### macOS

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/), the Apple Silicon or Intel version depending on your Mac, and open it.
2. In Terminal, inside the project folder:
   ```bash
   sh install.sh
   ```
3. Open `http://localhost:8090` and log in with the username and password it shows.

### Linux and Raspberry Pi

Works on Ubuntu, Debian, Linux Mint, Fedora, 64-bit Raspberry Pi OS, etc.

```bash
# If you don't have Docker:
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER      # log out and back in

# Install Gofannon (inside the project folder):
sh install.sh
```

Open `http://localhost:8090` or, from another computer on your network, `http://DEVICE-IP:8090`.

> **Raspberry Pi:** you need 64-bit Raspberry Pi OS and, ideally, 4 GB of RAM. The first build can take more than half an hour.

### NAS (QNAP, Synology, Unraid, TrueNAS, OpenMediaVault)

| Brand | Docker app | Where to enable SSH |
|---|---|---|
| QNAP | Container Station | Control Panel → Telnet/SSH |
| Synology | Container Manager | Control Panel → Terminal & SNMP |
| Unraid, TrueNAS, OpenMediaVault | Docker (built in or as a plugin) | System settings |

1. Install the Docker app from the NAS app store.
2. Copy the project folder to a shared folder, for example `/share/Container/gofannon` or `/volume1/docker/gofannon`. If your NAS takes snapshots or backups, choose a folder included in them.
3. Connect over SSH and run:
   ```bash
   cd /path/to/gofannon
   sudo sh install.sh
   ```
4. Open `http://NAS-IP:8090`.

**Port in use:** if another app already uses port 8090, install with a different port. With `sudo`, the variable goes after it:
```bash
sudo WEB_PORT=8095 sh install.sh
```

**Without SSH:** you can also create the project from the NAS Docker app using `docker-compose.yml`. First copy `.env.example` to `.env` and set a password in `APP_PASS`.

### Manual installation

```bash
cp .env.example .env      # edit it and set a password in APP_PASS
docker compose up -d --build
```

### What's in the repository

| File or folder | What it's for |
|---|---|
| `install.ps1` | Installer for Windows |
| `install.sh` | Installer for macOS, Linux, Raspberry Pi and NAS |
| `docker-compose.yml` | How the container is started |
| `.env.example` | Settings template. The installer creates your `.env` from it |
| `app/` | The application |
| `LICENSE`, `NOTICE` | License, authorship and third-party notices |
| `Installation-guide.pdf`, `Usage-guide.pdf` | Full guides with screenshots, in English |
| `Guia-de-instalacion.pdf`, `Guia-de-uso.pdf` | The same guides in Spanish |

Installing also creates `.env` (your settings) and `data/` (your projects and Claude session). They are the only things that are yours: everything else can be replaced when updating. Neither is uploaded to the repository.

## First access

1. Open the address the installer gave you: `http://localhost:8090` on the same computer or `http://DEVICE-IP:8090` from another one.
2. Log in with the username and password. They are also in `.env` (`APP_USER` and `APP_PASS`).
3. At the top left you'll see the version and a status line:

| Indicator | Meaning |
|---|---|
| `arduino-cli ✓` | Can compile for Arduino Uno and Nano |
| `ESP32 (wasm) ✓` | Can compile for the Pico and ESP32 boards |
| `Claude ✓` / `Claude — sin cuenta` | Whether the chat has an account linked |

Click **Ejemplo** (Example) and then **▶ Ejecutar** (Run). If the LED blinks, the installation is complete.

> During the first few minutes, the app installs the most common Arduino libraries in the background. If a compile says a library is missing, wait a little and try again.

## Linking your Claude account

The chat is **optional**: everything else works without an account.

> **Gofannon does not ship with any account. Each installation links its own.** You need a paid Claude subscription (Pro, Max, Team or Enterprise). The chat uses your subscription through Claude Code, **not an API key**: there are no extra charges and usage counts towards your plan's limits.

### Option 1: from the web app (recommended)

1. Open the **Claude** tab in the right-hand panel.
2. Click **Conectar mi cuenta** (Link my account). claude.ai opens in another tab. If the browser blocks it, use the «Abre este enlace» (Open this link) link.
3. Sign in to claude.ai and authorize access.
4. Copy the whole code that claude.ai shows you.
5. Go back to the app, paste it and click **Terminar** (Finish).
6. You'll see **✓ Cuenta de Claude conectada** (Claude account linked) and a test confirming that Claude responds.

You have 10 minutes between steps 2 and 5. If time runs out or the code fails, click **Volver a empezar** (Start over).

### Option 2: paste a token generated on another computer

1. On any computer with [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) installed, run `claude setup-token`. You get a token that starts with `sk-ant-oat01-`.
2. In the app: **Claude** tab → **Ya tengo un token** (I already have a token) → paste it → **Guardar** (Save).

### Option 3: in the `.env` file (administrators)

Put the token in `CLAUDE_CODE_OAUTH_TOKEN=` and apply the change with `docker compose up -d`. If a token was also saved from the web app, that one is used.

### Check, change or unlink

With an account linked, the Claude tab shows **Probar** (Test), which asks a minimal question, and **Desconectar** (Unlink), which deletes the token from the server.

### Account security

- The token is stored **only on your server** (`data/claude-config/`). It is never sent to the browser or shown on screen.
- It lasts one year. When it expires, the test fails: unlink and link again.
- **Anyone who can access your web app can use the chat with your account.** That's why the installer sets a username and password.
- Inside the app, Claude **can only search the internet and read the files you attach**. It does not run commands or touch your projects or the server.

## How to use it

> This is a summary. The [Usage guide](Usage-guide.pdf) covers everything with screenshots.

### The screen

| Area | What's there |
|---|---|
| **Top bar** | Project name, Nuevo (New), Abrir (Open), Guardar (Save), Ejemplo (Example), Ficha (Sheet), undo and redo, main board, Cable (Wire) and its colour, ▶ Ejecutar (Run) and ■ Parar (Stop) |
| **Left panel** | Project base (board, breadboards, beginner mode), part search and part list by category and, at the bottom, the **Propiedades** (Properties) of the selection |
| **Centre** | The 3D workbench with the view cube and a context help bar |
| **Right panel** | Tabs **Código** (Code), **Monitor serie** (Serial monitor), **Claude**, **Avisos** (Warnings) and **Vista 2D** (2D view) |

### Your first circuit: a blinking LED

1. **Nuevo** → give it a name → **Arduino Uno** → **Crear proyecto** (Create project).
2. **Pasivos** (Passives) → **Resistencia 220 Ω** → click on the breadboard. `R` rotates it and `Esc` cancels.
3. **Optoelectrónica** (Optoelectronics) → **LED rojo 5 mm** (red LED), with the long leg (anode) in the same column as the resistor.
4. **Cable** (`W`): from the free column of the resistor to pin 13. Another wire from the LED's short leg to GND.
5. In the **Código** tab:
   ```cpp
   void setup() {
     pinMode(13, OUTPUT);
   }

   void loop() {
     digitalWrite(13, HIGH);
     delay(500);
     digitalWrite(13, LOW);
     delay(500);
   }
   ```
6. **▶ Ejecutar**: it compiles and the LED blinks.

> Try removing the resistor: the **Avisos** tab will say too much current is flowing and, if you insist, the LED will burn out.

### Camera

| Action | How |
|---|---|
| Rotate | Right mouse button and drag |
| Pan | Middle button, or `Shift` + right button |
| Zoom | Mouse wheel |
| Fixed views | Click a face, edge or corner of the view cube |
| Home view | ⌂ button next to the cube |

### Parts

The library has **over 240 parts**, each with a 3D model and behaviour based on its datasheet:

| Category | Examples |
|---|---|
| Passives | Resistors from 10 Ω to 1 MΩ, ceramic and electrolytic capacitors |
| Input | Push buttons, potentiometers, encoder, joystick, membrane keypads, switches |
| Optoelectronics | 3 and 5 mm LEDs, RGB LED, infrared LED, 7-segment displays |
| Semiconductors | Diodes, zeners, bipolar, Darlington and MOSFET transistors |
| Integrated circuits | NE555, op-amps, 74HC and CD4000 logic, drivers, ATtiny85, ATmega328P |
| Sensors | Temperature, humidity, pressure, light, colour, distance, motion, gas, current, compass… |
| Displays | OLED, TFT (also touch), Nokia 5110, e-paper, character LCD |
| Modules | RFID, GPS, clock, microSD, Bluetooth, I2C LCD/OLED, LED matrices, NeoPixel strips |
| Communications | GSM, ESP-01 Wi-Fi, HC-12, DFPlayer, RS485, nRF24, LoRa, CAN, NFC, IR emitter |
| Actuators and power | Servos, DC and stepper motors, relays, buzzers, motor drivers, converters, charger |
| Power supply | Regulators, batteries, 18650 and LiPo cells |

- **Place:** click the part (or **Buscar pieza…**, Search part) and click on the breadboard. The bottom bar shows which hole each leg goes into.
- **Move:** drag it, even while the simulation is running.
- **Several at once:** `Shift` + drag draws a selection box; `Shift` + click adds or removes. They move together with their wires.
- **Delete:** select and press `Del`.
- **Properties:** selecting a part shows which hole each pin goes to, its datasheet limits, **live measurements** (voltage, current, power…) and its settings: resistor value, potentiometer position, light or temperature seen by a sensor… If it has a datasheet, the link appears.
- **Beginner mode:** each free hole shows what it's connected to (red `+` 5 V, orange `+` 3.3 V, blue `−` ground, and the signal name). It warns about typical mistakes.

### Wires

- **Make a wire:** **Cable** or `W`, click the start and then the end. The marker turns green on free points and red on occupied ones.
- **Colour:** pick it in the box next to the **Cable** button before drawing.
- **Move an end:** select the wire and drag the orange dot.
- **Shape it:** drag its control points. Double-click a point to remove it.
- **Pads and connectors under the board:** in wire mode they appear labelled so you can wire them.

### Breadboards

From the project base: mini (17 columns), half (30), full (63) or custom size; **up to 6 breadboards** (their holes are named `2.a1`, `3.tp5`…). They move with everything plugged into them and rotate 90° when empty.

### Main boards

| Board | Programmable | What is simulated |
|---|---|---|
| Arduino Uno R3 | Yes (emulated ATmega328P) | Digital, analog, PWM, interrupts, serial, I2C and SPI. Warns if a pin exceeds 40 mA; the USB fuse trips at 500 mA |
| Arduino Nano | Yes | Same as the Uno, plus A6 and A7 |
| Raspberry Pi Pico | Yes (WebAssembly) | GPIO, PWM, ADC (GP26-28), interrupts, serial, I2C, SPI and on-board LED (GP25) |
| ESP32 DevKitC | Yes (WebAssembly) | GPIO, PWM/LEDC, 12-bit ADC, DAC, interrupts, serial, I2C, SPI, Preferences and FreeRTOS tasks |
| ESP32-S3 AMOLED 1.75" | Yes (your project as `.zip`) | Round touchscreen, buttons, SD, RTC, battery and audio |
| Raspberry Pi 4/5 (40 pins) | No | 5 V and 3.3 V supply and 3.3 V logic levels |
| Bench power supply | No | 0-30 V with current limit |

> The Pico and ESP32 boards work at **3.3 V**: if a pin receives 5 V, the board is marked as damaged.

### Programming

- The **Código** tab uses the Arduino language, just like the Arduino IDE.
- **▶ Ejecutar** saves, compiles on the server and starts the board. If nothing changed, it reuses the previous build. Errors appear in the log below.
- **Libraries:** the common ones are already there. If one is missing, use **Instalar librería…** (Install library) and type its name as it appears in the Arduino library manager.
- **Serial monitor:** shows what your program writes with `Serial.print`. What you type in the box reaches it through `Serial.read`.

### Simulation and warnings

While the circuit runs, the simulator computes real voltages and currents and compares them with each part's datasheet:

- **LEDs:** an LED above its maximum current warns and, at double, burns out.
- **Resistors:** a resistor dissipating too much heats up and eventually burns out.
- **Pins:** a pin sourcing too much current warns and can be damaged.
- **Short circuits:** they trip the power supply protection.
- **Transistors and MOSFETs:** they use real models (cut-off, active region, saturation).

The **Avisos** tab collects everything, with the parts and holes involved. A burnt part is replaced with **Sustituir pieza** (Replace part) in its Properties.

### Interacting with the circuit

| I want to… | How |
|---|---|
| Press a button | Hold the mouse on it while the simulation runs |
| Turn a potentiometer, joystick or encoder | Controls in **Propiedades** |
| Change the light, temperature, distance… a sensor sees | Set the value in **Propiedades** |
| Touch a touchscreen | Click or drag on the screen |
| Use a membrane keypad | Its keys in **Propiedades** |
| Send text to the board | **Monitor serie** box |

Displays show in 3D exactly what your code draws, and buzzers and speakers play through your computer's speakers.

### ESP32-S3 AMOLED: your own firmware

With the Waveshare ESP32-S3-Touch-AMOLED-1.75 board, the Code tab becomes a firmware panel to emulate a complete Arduino project:

1. **⬆ Subir proyecto (.zip)** (Upload project): zip the folder that contains the `.ino`. If it has `tools/sdcard/`, it is used as a virtual SD card.
2. **▶ Ejecutar:** flashes the firmware and powers the board on.
3. Touch the screen with the mouse, use the **PWR** and **BOOT** buttons and watch the serial monitor.
4. You can edit the files right there (`Ctrl` + `S`) and click **⚙ Compilar** (Compile).

### 2D view, schematic and project sheet

- **2D view:** breadboard from above, **schematic** with simulated voltages, inline view and net labels. Hovering over a line highlights its connection. Exports to **SVG** or **PNG**.
- **Ficha** (Sheet): generates a document with a cover and 3D capture, bill of materials with references (R1, D1, U1…), assembly, schematic, connections, power consumption, warnings, code and your notes. You can **print it or save it as PDF**, or download it as **Markdown**.

### Saving and opening projects

**Guardar** stores the assembly, code, notes and a copy of the parts it uses on the server. **Abrir proyecto…** lists saved projects. `Ctrl` + `Z` and `Ctrl` + `Y` undo and redo.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `W` | Wire mode (again to exit) |
| `R` | Rotate the part while placing it |
| `M` | Move the selected part |
| `Del` | Delete the selection |
| `Esc` | Cancel and clear the selection |
| `Ctrl` + `Z` / `Ctrl` + `Y` | Undo / redo |
| `Ctrl` + `A` | Select all |
| `Shift` + drag | Selection box |
| `Shift` + click | Add to or remove from the selection |
| `Enter` in the chat | Send (`Shift` + `Enter`: new line) |

## Claude chat: parts from datasheets, code and questions

The **Claude** tab is an electronics assistant built into the simulator. First you need to [link your account](#linking-your-claude-account).

### Adding new parts

Ask for a part, for example: *"add an SCD40 CO2 sensor"*. Claude looks up its datasheet and proposes the part: pinout, electrical limits and behaviour. The app checks it and, if it's valid, the **Añadir a la biblioteca** (Add to library) button appears.

### Uploading your own datasheets

Click **📎 Adjuntar ficha** (Attach datasheet), **drag a PDF** into the chat or **paste an image**: up to 4 files of 25 MB each (`MAX_UPLOAD_MB`). Claude uses your document as the main source and the part stays **linked to your copy of the datasheet**, which you'll see in its Properties.

It's the most reliable way to add uncommon components, modules with no documentation online, or a specific manufacturer's version.

### Code and projects

Ask for a program or a complete project, for example: *"make me a thermometer with the DHT22 and the OLED"*. If it replies with code, **Usar este código en el editor** (Use this code in the editor) sends it to the Code tab, ready to run.

### Electronics questions

Ask which resistor to use for an LED, why your circuit doesn't work, or how to use an IC. The conversation continues until you click **Nueva conversación** (New conversation).

> **Privacy:** inside the app, Claude can only search the internet and read the files you attach. It cannot touch your projects or the server.

## Pico and ESP32 from another computer (HTTPS)

The Pico and ESP32 boards are emulated with a browser feature (`SharedArrayBuffer`) that is only allowed on secure connections: `https://` or `localhost`.

- **On the same computer** (`http://localhost:8090`) everything works.
- **From another computer** using `http://IP:8090`, the Arduino Uno and Nano work, but the Pico and ESP32 ask for HTTPS.

**Option A: exception in Chrome or Edge** (quickest, for your home network)
1. Open `chrome://flags/#unsafely-treat-insecure-origin-as-secure` (in Edge, `edge://flags/#…`).
2. Enter the app's address, for example `http://192.168.1.50:8090`.
3. Set it to **Enabled** and click **Relaunch**. It has to be done in each browser.

**Option B: real HTTPS**, with [Tailscale](https://tailscale.com/) (*Serve* feature) or a reverse proxy with a certificate (Caddy, Nginx Proxy Manager, Traefik…).

> If you use a reverse proxy, it must keep the `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers the app sends. Without them, the Pico and ESP32 won't work.

## Access from outside your home

The simplest and safest way is to **not open ports on your router** and use a private network such as Tailscale (free for personal use). Install it on the Gofannon machine and on your phone or laptop, and connect to `http://100.x.y.z:8090`. Its *Serve* feature also gives you HTTPS.

If you publish it on the internet with your own domain, **always set a username and password** and use a reverse proxy with HTTPS. Remember that anyone who gets in can use your Claude account's quota.

## Configuration

Settings live in the `.env` file. After changing something, run `docker compose up -d`.

| Setting | What it does | Default |
|---|---|---|
| `WEB_PORT` | Web port | `8090` |
| `APP_USER`, `APP_PASS` | Username and password (empty = no password) | `admin` / random |
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude token (better to link from the web app) | empty |
| `CHAT_TIMEOUT_MS` | Maximum time for a chat reply | `240000` (4 min) |
| `MAX_UPLOAD_MB` | Maximum size of each chat attachment | `25` |
| `AUTO_LIBS` | `1` = install common libraries at startup | `1` |
| `CPU_LIMIT`, `MEM_LIMIT` | Container CPU and memory limits | `2.0` / `2g` |

## Maintenance

Run the commands inside the installation folder. On Linux and NAS, add `sudo` if you get "permission denied".

| Command | What for |
|---|---|
| `docker compose ps` | Check it's running (`healthy` = all good) |
| `docker compose logs -f` | Live log |
| `docker compose restart` | Restart |
| `docker compose down` | Stop |
| `docker compose up -d` | Start, or apply `.env` changes |

### Updating to a new version

1. Back up `data/` and `.env`.
2. **With Git:** run `git pull`. **Without Git:** delete the `app/` folder and copy in the new version's folder along with the other files, without touching `data/` or `.env`.
3. Run the installer again: it keeps your settings and data.
4. Reload the browser without cache (`Ctrl` + `F5`).

### Backups

```bash
docker compose stop
# copy the data/ folder and the .env file wherever you want
docker compose start
```

Each project is a file in `data/projects/`.

### Uninstalling

```bash
docker compose down --rmi all
```

Then delete the folder. **This also deletes your projects:** copy `data/` first if you want to keep them.

## Troubleshooting

First, check the log: `docker compose logs --tail 100`.

| Symptom | Solution |
|---|---|
| "No encuentro Docker" / "Docker no responde" (Docker not found / not responding) | Open Docker Desktop and wait until it's ready. On Linux: `sudo systemctl start docker` |
| "permission denied … Docker daemon" | Use `sudo` or add your user to the `docker` group |
| "port is already allocated" | Change `WEB_PORT` in `.env` and run the installer again |
| The build fails while downloading | Temporary network issue: run the installer again. Some NAS need DNS servers added (see below) |
| Windows: "running scripts is disabled" | `powershell -ExecutionPolicy Bypass -File install.ps1` |
| I don't know the username and password | They're in `.env` (`APP_USER`, `APP_PASS`) |
| The Pico or ESP32 ask for HTTPS | [Pico and ESP32 from another computer](#pico-and-esp32-from-another-computer-https) |
| `arduino-cli ✗` in the header | Run the installer again |
| "No such file or directory" on an `#include` | That library is missing: **Instalar librería…** |
| "No se pudo iniciar la sesión de Claude Code" (couldn't start Claude Code session) | The server has no internet or a proxy blocks it. Use option 2 to link Claude |
| The Claude test says "Authentication error" | Token expired or revoked: **Desconectar** and link again |
| "Claude tardó demasiado" (Claude took too long) | Increase `CHAT_TIMEOUT_MS` in `.env` |
| It's slow | The simulation runs in your browser: close heavy tabs and use Chrome or Edge |

**DNS on some NAS:** if the app starts but can't install libraries or use the chat, add this to `docker-compose.yml`, below `restart: unless-stopped` and with the same indentation, then run `docker compose up -d`:

```yaml
    dns:
      - 1.1.1.1
      - 9.9.9.9
```

If none of this solves it, [open an issue](https://github.com/Gredix42/Gofannon/issues) with the version (top left in the app), your system and the last lines of `docker compose logs --tail 100`.

## What is not simulated

- The ESP32's own Wi-Fi and Bluetooth. External modules (ESP-01, HC-05, SIM800L…) do respond to their commands.
- The Pico's PIO and second core.
- High-frequency effects: noise, interference and real radio frequency.
- Generic parts with no behaviour of their own can be placed and wired, and their power supply is monitored, but they do nothing else.

If a part is missing, **ask Claude for it in the chat** or upload its datasheet.

## Documentation

- [Installation guide (PDF)](Installation-guide.pdf): installation on each system, Claude account, HTTPS, maintenance and troubleshooting.
- [Usage guide (PDF)](Usage-guide.pdf): every simulator feature, with screenshots.

Also available in Spanish: [Guía de instalación](Guia-de-instalacion.pdf) · [Guía de uso](Guia-de-uso.pdf).

## License

Gofannon is distributed under the **[PolyForm Noncommercial License 1.0.0](LICENSE)**.

- ✔ You can **use, modify and share it for free for non-commercial purposes**: personal use, learning, schools, non-profit associations…
- ✘ **No commercial use is allowed**, including of modified versions.
- Third-party components listed in [`NOTICE`](NOTICE) keep their own licenses.

*Independent project, not affiliated with Anthropic, Arduino, Raspberry Pi or Espressif. Product names are trademarks of their respective owners.*

<p align="right"><a href="#readme-top">⬆ Back to top</a> · <a href="#español">🇪🇸 Leer en español</a></p>

---

# Español

*Gofannon es el dios herrero de la mitología galesa, maestro de los artesanos.*

Gofannon se instala en tu propio equipo, servidor o NAS con Docker y se usa desde el navegador. No hace falta instalar compiladores ni nada más. Montas el circuito en una protoboard en 3D, lo programas con el lenguaje de Arduino y la simulación calcula tensiones y corrientes reales. Las pantallas muestran lo que dibuja tu código, los zumbadores suenan y, si te equivocas, los LED se queman igual que en la realidad.

> 📗 **Guías completas en español (PDF, con capturas):** [Guía de instalación](Guia-de-instalacion.pdf) · [Guía de uso](Guia-de-uso.pdf)

Opcionalmente puedes **conectar tu cuenta de Claude**. Así tienes un asistente de electrónica que **crea piezas nuevas a partir de sus fichas técnicas** (también de PDF que le subas), propone código y proyectos y resuelve dudas.

## Índice

- [Características](#características)
- [Requisitos](#requisitos)
- [Instalación](#instalación)
- [Primer acceso](#primer-acceso)
- [Conectar tu cuenta de Claude](#conectar-tu-cuenta-de-claude)
- [Cómo se usa](#cómo-se-usa)
- [Chat con Claude: piezas desde fichas técnicas, código y dudas](#chat-con-claude-piezas-desde-fichas-técnicas-código-y-dudas)
- [Pico y ESP32 desde otro equipo (HTTPS)](#pico-y-esp32-desde-otro-equipo-https)
- [Acceso desde fuera de casa](#acceso-desde-fuera-de-casa)
- [Configuración](#configuración)
- [Mantenimiento](#mantenimiento)
- [Problemas frecuentes](#problemas-frecuentes)
- [Qué no se simula](#qué-no-se-simula)
- [Documentación](#documentación)
- [Licencia](#licencia)

---

## Características

**Simulador**
- **Protoboards en 3D:** mini, media, completa o de tamaño personalizado, hasta 6 a la vez.
- **Placas principales:** Arduino Uno y Nano, Raspberry Pi Pico, ESP32 DevKitC, ESP32-S3 AMOLED 1,75", cabecera de Raspberry Pi 4/5 y fuente de laboratorio.
- **Más de 240 piezas** con modelo 3D y comportamiento según su ficha técnica: pasivos, LED y displays, transistores y MOSFET, integrados (555, operacionales, lógica 74HC/CD4000, ATtiny85…), sensores, pantallas OLED/TFT/tinta electrónica/LCD, módulos RFID, GPS, radio, motores, servos, relés y más.
- **Simulación eléctrica real:** tensiones, corrientes y potencias en vivo. Avisa cuando se superan los límites de la ficha técnica: LED y resistencias que se queman, pines que entregan demasiada corriente, cortocircuitos y pines de 3,3 V que reciben 5 V.
- **Librerías reales de Arduino**, también en la Pico y los ESP32. Las habituales vienen instaladas y puedes añadir cualquier otra del gestor de librerías.
- **Firmware propio en la ESP32-S3 AMOLED:** subes tu proyecto de Arduino en un `.zip` y se emula completo, con pantalla táctil, botones, SD, RTC, batería y audio.

**Edición y documentación**
- **Todo se mueve en cualquier momento,** también con la simulación en marcha: piezas, extremos de cables, protoboards con lo que llevan y la placa principal.
- **Modo principiante:** muestra a qué está conectado cada agujero y avisa de errores típicos (LED al revés, electrolítico invertido…).
- **Vista 2D:** protoboard desde arriba, esquema eléctrico con tensiones, vista en fila y etiquetas de red. Se exporta a SVG o PNG.
- **Ficha del proyecto:** lista de materiales, montaje, esquema, conexiones, consumos, avisos y código. Se imprime, se guarda en PDF o se exporta a Markdown.
- **Monitor serie,** deshacer y rehacer, y proyectos guardados en el servidor.

**Chat con Claude** (opcional)
- **Crea piezas nuevas** a partir de su ficha técnica, que busca en internet o que tú le **adjuntas en PDF o imagen**.
- **Genera código y proyectos,** que pasas al editor con un clic.
- **Resuelve dudas** de electrónica y de tu montaje.
- **Cada instalación conecta su propia cuenta de Claude** desde la web. No necesita clave de API.

**Instalación**
- Instaladores para **Windows, macOS, Linux, Raspberry Pi y NAS**, con usuario y contraseña generados automáticamente.
- Imagen de Docker para **x86_64 y ARM64**.

## Requisitos

| | Mínimo | Recomendado |
|---|---|---|
| **Procesador** | 64 bits (x86_64 o ARM64) | 4 núcleos |
| **Memoria libre** | 2 GB | 4 GB |
| **Disco libre** | 4 GB | 6 GB |
| **Navegador** | Chrome, Edge o Firefox recientes | Chrome o Edge |
| **Internet** | Durante la instalación y para el chat con Claude | |
| **Software** | [Docker](https://docs.docker.com/get-docker/) (Docker Desktop en Windows y macOS) | |

La simulación corre en el navegador de quien la usa, así que el servidor puede ser modesto. Lo que más le cuesta es compilar el código: un par de segundos cada vez.

> ARM64 (Raspberry Pi 4/5, Mac con Apple Silicon) está preparado, pero se ha probado sobre todo en x86_64.

## Instalación

Descarga el proyecto de una de estas formas:

- **Con Git:**
  ```bash
  git clone https://github.com/Gredix42/Gofannon.git
  cd Gofannon
  ```
- **Sin Git:** descarga el `.zip` de la última versión en [Releases](https://github.com/Gredix42/Gofannon/releases), o con el botón verde **Code → Download ZIP**, y descomprímelo.

La primera instalación tarda **entre 5 y 20 minutos**, porque descarga los compiladores. Al terminar, el instalador muestra la dirección de la web, el usuario y la contraseña.

### Windows

1. Instala [Docker Desktop](https://www.docker.com/products/docker-desktop/) con las opciones por defecto (deja marcado **WSL 2**), reinicia si te lo pide y ábrelo. Espera a que ponga **Engine running** en verde.
2. En la carpeta del proyecto, haz clic derecho en `install.ps1` → **Ejecutar con PowerShell**.
3. Al acabar se abre el navegador. Entra con el usuario y la contraseña que muestra la ventana.

Si Windows no deja ejecutar el script, abre PowerShell en la carpeta y escribe:
```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

> Docker Desktop tiene que estar abierto para que la web funcione. En su configuración puedes activar *Start Docker Desktop when you sign in*.

### macOS

1. Instala [Docker Desktop](https://www.docker.com/products/docker-desktop/), versión Apple Silicon o Intel según tu Mac, y ábrelo.
2. En Terminal, dentro de la carpeta del proyecto:
   ```bash
   sh install.sh
   ```
3. Abre `http://localhost:8090` y entra con el usuario y la contraseña que muestra.

### Linux y Raspberry Pi

Funciona en Ubuntu, Debian, Linux Mint, Fedora, Raspberry Pi OS de 64 bits, etc.

```bash
# Si no tienes Docker:
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER      # cierra la sesión y vuelve a entrar

# Instalar Gofannon (dentro de la carpeta del proyecto):
sh install.sh
```

Abre `http://localhost:8090` o, desde otro equipo de tu red, `http://IP-DEL-EQUIPO:8090`.

> **Raspberry Pi:** necesitas Raspberry Pi OS de 64 bits y, mejor, 4 GB de RAM. La primera construcción puede tardar más de media hora.

### NAS (QNAP, Synology, Unraid, TrueNAS, OpenMediaVault)

| Fabricante | Aplicación de Docker | Dónde activar SSH |
|---|---|---|
| QNAP | Container Station | Panel de control → Telnet/SSH |
| Synology | Container Manager | Panel de control → Terminal y SNMP |
| Unraid, TrueNAS, OpenMediaVault | Docker (de serie o complemento) | Ajustes del sistema |

1. Instala la aplicación de Docker desde la tienda del NAS.
2. Copia la carpeta del proyecto a una carpeta compartida, por ejemplo `/share/Container/gofannon` o `/volume1/docker/gofannon`. Si tu NAS hace instantáneas o copias de seguridad, elige una carpeta incluida en ellas.
3. Conéctate por SSH y ejecuta:
   ```bash
   cd /ruta/a/gofannon
   sudo sh install.sh
   ```
4. Abre `http://IP-DEL-NAS:8090`.

**Puerto ocupado:** si el 8090 ya lo usa otra aplicación, instala con otro puerto. Con `sudo`, la variable va después:
```bash
sudo WEB_PORT=8095 sh install.sh
```

**Sin SSH:** también puedes crear el proyecto desde la aplicación de Docker del NAS con `docker-compose.yml`. Antes, copia `.env.example` como `.env` y escribe una contraseña en `APP_PASS`.

### Instalación manual

```bash
cp .env.example .env      # edítalo y pon una contraseña en APP_PASS
docker compose up -d --build
```

### Qué contiene el repositorio

| Archivo o carpeta | Para qué sirve |
|---|---|
| `install.ps1` | Instalador para Windows |
| `install.sh` | Instalador para macOS, Linux, Raspberry Pi y NAS |
| `docker-compose.yml` | Cómo se arranca el contenedor |
| `.env.example` | Plantilla de ajustes. El instalador crea con ella tu `.env` |
| `app/` | El programa |
| `LICENSE`, `NOTICE` | Licencia y avisos de autoría y de componentes de terceros |
| `Guia-de-instalacion.pdf`, `Guia-de-uso.pdf` | Guías completas con capturas, en español |
| `Installation-guide.pdf`, `Usage-guide.pdf` | Las mismas guías en inglés |

Al instalar se crean además `.env` (tus ajustes) y `data/` (tus proyectos y la sesión de Claude). Son lo único tuyo: todo lo demás se puede reemplazar al actualizar. Ninguno de los dos se sube al repositorio.

## Primer acceso

1. Abre la dirección que te dio el instalador: `http://localhost:8090` en el mismo equipo o `http://IP-DEL-EQUIPO:8090` desde otro.
2. Entra con el usuario y la contraseña. También están en `.env` (`APP_USER` y `APP_PASS`).
3. Arriba a la izquierda verás la versión y una línea de estado:

| Indicador | Significado |
|---|---|
| `arduino-cli ✓` | Puede compilar para Arduino Uno y Nano |
| `ESP32 (wasm) ✓` | Puede compilar para la Pico y los ESP32 |
| `Claude ✓` / `Claude — sin cuenta` | Si el chat tiene una cuenta conectada |

Pulsa **Ejemplo** y luego **▶ Ejecutar**. Si el LED parpadea, la instalación está completa.

> Durante los primeros minutos, la web instala en segundo plano las librerías de Arduino más habituales. Si al compilar dice que falta una, espera un poco y vuelve a probar.

## Conectar tu cuenta de Claude

El chat es **opcional**: todo lo demás funciona sin cuenta.

> **Gofannon no trae ninguna cuenta. Cada instalación conecta la suya.** Necesitas una suscripción de pago de Claude (Pro, Max, Team o Enterprise). El chat usa tu suscripción a través de Claude Code, **no una clave de API**: no hay cobros aparte y lo que uses cuenta dentro de los límites de tu plan.

### Opción 1: desde la web (recomendada)

1. Abre la pestaña **Claude**, en el panel derecho.
2. Pulsa **Conectar mi cuenta**. Se abre claude.ai en otra pestaña. Si el navegador la bloquea, usa el enlace «Abre este enlace».
3. Inicia sesión en claude.ai y autoriza el acceso.
4. Copia entero el código que te muestra claude.ai.
5. Vuelve a la web, pégalo y pulsa **Terminar**.
6. Verás **✓ Cuenta de Claude conectada** y una prueba que confirma que Claude responde.

Tienes 10 minutos entre el paso 2 y el 5. Si se pasa el tiempo o el código falla, pulsa **Volver a empezar**.

### Opción 2: pegar un token generado en otro equipo

1. En cualquier ordenador con [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) instalado, ejecuta `claude setup-token`. Obtienes un token que empieza por `sk-ant-oat01-`.
2. En la web: pestaña **Claude** → **Ya tengo un token** → pégalo → **Guardar**.

### Opción 3: en el archivo `.env` (administradores)

Escribe el token en `CLAUDE_CODE_OAUTH_TOKEN=` y aplica el cambio con `docker compose up -d`. Si también hay un token guardado desde la web, se usa el de la web.

### Comprobar, cambiar o desconectar

Con una cuenta conectada, la pestaña Claude muestra **Probar**, que hace una pregunta mínima, y **Desconectar**, que borra el token del servidor.

### Seguridad de la cuenta

- El token se guarda **solo en tu servidor** (`data/claude-config/`). Nunca se envía al navegador ni aparece en pantalla.
- Dura un año. Cuando caduque, la prueba fallará: desconecta y vuelve a conectar.
- **Quien pueda entrar en tu web podrá usar el chat con tu cuenta.** Por eso el instalador pone usuario y contraseña.
- Dentro de la web, Claude **solo puede buscar en internet y leer los archivos que le adjuntas**. No ejecuta comandos ni toca tus proyectos ni el servidor.

## Cómo se usa

> Esto es un resumen. La [Guía de uso](Guia-de-uso.pdf) lo explica todo con capturas.

### La pantalla

| Zona | Qué hay |
|---|---|
| **Barra superior** | Nombre del proyecto, Nuevo, Abrir, Guardar, Ejemplo, Ficha, deshacer y rehacer, placa principal, Cable y su color, ▶ Ejecutar y ■ Parar |
| **Panel izquierdo** | Base del proyecto (placa, protoboards, modo principiante), buscador y lista de piezas por categorías y, abajo, las **Propiedades** de lo seleccionado |
| **Centro** | La mesa en 3D con el cubo de vistas y una barra de ayuda contextual |
| **Panel derecho** | Pestañas **Código**, **Monitor serie**, **Claude**, **Avisos** y **Vista 2D** |

### Tu primer circuito: un LED que parpadea

1. **Nuevo** → ponle nombre → **Arduino Uno** → **Crear proyecto**.
2. **Pasivos** → **Resistencia 220 Ω** → clic sobre la protoboard. `R` la gira y `Esc` cancela.
3. **Optoelectrónica** → **LED rojo 5 mm**, con la pata larga (ánodo) en la misma columna que la resistencia.
4. **Cable** (`W`): desde la columna libre de la resistencia hasta el pin 13. Otro cable desde la pata corta del LED hasta GND.
5. En la pestaña **Código**:
   ```cpp
   void setup() {
     pinMode(13, OUTPUT);
   }

   void loop() {
     digitalWrite(13, HIGH);
     delay(500);
     digitalWrite(13, LOW);
     delay(500);
   }
   ```
6. **▶ Ejecutar**: compila y el LED parpadea.

> Prueba a quitar la resistencia: la pestaña **Avisos** dirá que pasa demasiada corriente y, si insistes, el LED se quemará.

### Cámara

| Acción | Cómo |
|---|---|
| Girar | Botón derecho y arrastrar |
| Desplazar | Botón central, o `Mayús` + botón derecho |
| Acercar y alejar | Rueda del ratón |
| Vistas fijas | Clic en una cara, arista o esquina del cubo de vistas |
| Vista inicial | Botón ⌂ junto al cubo |

### Piezas

La biblioteca tiene **más de 240 piezas**, cada una con modelo 3D y comportamiento según su ficha técnica:

| Categoría | Ejemplos |
|---|---|
| Pasivos | Resistencias de 10 Ω a 1 MΩ, condensadores cerámicos y electrolíticos |
| Entrada | Pulsadores, potenciómetros, encoder, joystick, teclados de membrana, interruptores |
| Optoelectrónica | LED de 3 y 5 mm, LED RGB, LED infrarrojo, displays de 7 segmentos |
| Semiconductores | Diodos, zéner, transistores bipolares, Darlington y MOSFET |
| Circuitos integrados | NE555, operacionales, lógica 74HC y CD4000, drivers, ATtiny85, ATmega328P |
| Sensores | Temperatura, humedad, presión, luz, color, distancia, movimiento, gases, corriente, brújula… |
| Pantallas | OLED, TFT (también táctil), Nokia 5110, tinta electrónica, LCD de caracteres |
| Módulos | RFID, GPS, reloj, microSD, Bluetooth, LCD/OLED I2C, matrices LED, tiras NeoPixel |
| Comunicaciones | GSM, Wi-Fi ESP-01, HC-12, DFPlayer, RS485, nRF24, LoRa, CAN, NFC, emisor IR |
| Actuadores y potencia | Servos, motores DC y paso a paso, relés, zumbadores, drivers de motor, convertidores, cargador |
| Alimentación | Reguladores, pilas, baterías 18650 y LiPo |

- **Colocar:** clic en la pieza (o **Buscar pieza…**) y clic sobre la protoboard. La barra inferior dice a qué agujero va cada pata.
- **Mover:** arrástrala, también con la simulación en marcha.
- **Varias a la vez:** `Mayús` + arrastrar dibuja un recuadro; `Mayús` + clic añade o quita. Se mueven con sus cables.
- **Borrar:** selecciona y pulsa `Supr`.
- **Propiedades:** al seleccionar una pieza ves a qué agujero va cada pin, los límites de su ficha técnica, las **medidas en vivo** (tensión, corriente, potencia…) y sus ajustes: valor de la resistencia, posición del potenciómetro, luz o temperatura que recibe un sensor… Si tiene ficha técnica, aparece el enlace.
- **Modo principiante:** cada agujero libre muestra a qué está conectado (`+` rojo 5 V, `+` naranja 3,3 V, `−` azul masa, y el nombre de la señal). Avisa de errores típicos.

### Cables

- **Hacer un cable:** **Cable** o `W`, clic en el origen y clic en el destino. El marcador se pone verde en los puntos libres y rojo en los ocupados.
- **Color:** elígelo en el cuadro junto al botón **Cable** antes de hacerlo.
- **Cambiar un extremo:** selecciona el cable y arrastra la bolita naranja.
- **Darle forma:** arrastra sus puntos de control. Doble clic en un punto lo quita.
- **Pads y conectores bajo la placa:** en modo cable aparecen etiquetados para poder cablearlos.

### Protoboards

Desde **Base del proyecto**: tamaño mini (17 columnas), media (30), completa (63) o personalizado; **hasta 6 protoboards** (sus agujeros se llaman `2.a1`, `3.tp5`…). Se mueven con todo lo que llevan pinchado y se giran 90° cuando están vacías.

### Placas principales

| Placa | Programable | Qué se simula |
|---|---|---|
| Arduino Uno R3 | Sí (ATmega328P emulado) | Digital, analógico, PWM, interrupciones, serie, I2C y SPI. Avisa si un pin pasa de 40 mA; el fusible del USB salta a 500 mA |
| Arduino Nano | Sí | Igual que el Uno, más A6 y A7 |
| Raspberry Pi Pico | Sí (WebAssembly) | GPIO, PWM, ADC (GP26-28), interrupciones, serie, I2C, SPI y LED de la placa (GP25) |
| ESP32 DevKitC | Sí (WebAssembly) | GPIO, PWM/LEDC, ADC de 12 bits, DAC, interrupciones, serie, I2C, SPI, Preferences y tareas de FreeRTOS |
| ESP32-S3 AMOLED 1,75" | Sí (tu proyecto en `.zip`) | Pantalla redonda táctil, botones, SD, RTC, batería y audio |
| Raspberry Pi 4/5 (40 pines) | No | Alimentación de 5 V y 3,3 V y niveles de 3,3 V |
| Fuente de laboratorio | No | 0-30 V con límite de corriente |

> La Pico y los ESP32 trabajan a **3,3 V**: si a un pin le llegan 5 V, la placa se marca como dañada.

### Programar

- La pestaña **Código** usa el lenguaje de Arduino, igual que el Arduino IDE.
- **▶ Ejecutar** guarda, compila en el servidor y arranca la placa. Si no has cambiado nada, reutiliza la compilación anterior. Los errores salen en el registro de debajo.
- **Librerías:** las habituales ya están. Si falta alguna, **Instalar librería…** y escribe su nombre como en el gestor de Arduino.
- **Monitor serie:** muestra lo que escribe tu programa con `Serial.print`. Lo que escribas en la casilla le llega por `Serial.read`.

### Simulación y avisos

Con el circuito en marcha, el simulador calcula las tensiones y corrientes reales y las compara con la ficha técnica de cada pieza:

- **LED:** un LED por encima de su corriente máxima avisa y, al doble, se quema.
- **Resistencias:** una resistencia que disipa demasiado se calienta y acaba quemándose.
- **Pines:** un pin que entrega demasiada corriente avisa y puede dañarse.
- **Cortocircuitos:** hacen saltar la protección de la alimentación.
- **Transistores y MOSFET:** usan modelos reales (corte, zona activa, saturación).

La pestaña **Avisos** reúne todo, con la pieza y los agujeros implicados. Una pieza quemada se cambia con **Sustituir pieza**, en sus Propiedades.

### Interactuar con el circuito

| Quiero… | Cómo |
|---|---|
| Pulsar un pulsador | Mantén pulsado el ratón sobre él con la simulación en marcha |
| Mover un potenciómetro, joystick o encoder | Controles de **Propiedades** |
| Cambiar la luz, temperatura, distancia… de un sensor | Ajusta el valor en **Propiedades** |
| Tocar una pantalla táctil | Clic o arrastrar sobre la pantalla |
| Usar un teclado de membrana | Sus teclas en **Propiedades** |
| Enviar texto a la placa | Casilla del **Monitor serie** |

Las pantallas muestran en 3D exactamente lo que dibuja tu código, y los zumbadores y altavoces suenan por los altavoces de tu ordenador.

### ESP32-S3 AMOLED: tu propio firmware

Con la placa Waveshare ESP32-S3-Touch-AMOLED-1.75, la pestaña Código se convierte en un panel de firmware para emular un proyecto completo de Arduino:

1. **⬆ Subir proyecto (.zip):** comprime la carpeta que contiene el `.ino`. Si trae `tools/sdcard/`, se usa como tarjeta SD virtual.
2. **▶ Ejecutar:** graba el firmware y enciende la placa.
3. Toca la pantalla con el ratón, usa los botones **PWR** y **BOOT** y mira el Monitor serie.
4. Puedes editar los archivos ahí mismo (`Ctrl` + `S`) y pulsar **⚙ Compilar**.

### Vista 2D, esquema y ficha del proyecto

- **Vista 2D:** protoboard desde arriba, **esquema eléctrico** con las tensiones de la simulación, vista en fila y etiquetas de red. Al pasar el ratón por una línea se resalta su conexión. Se exporta a **SVG** o **PNG**.
- **Ficha:** genera un documento con portada y captura 3D, lista de materiales con referencias (R1, D1, U1…), montaje, esquema, conexiones, consumos, avisos, código y tus notas. Se puede **imprimir o guardar en PDF**, o descargar en **Markdown**.

### Guardar y abrir proyectos

**Guardar** almacena en el servidor el montaje, el código, las notas y una copia de las piezas que usa. **Abrir proyecto…** lista los guardados. `Ctrl` + `Z` y `Ctrl` + `Y` deshacen y rehacen.

### Atajos de teclado

| Tecla | Acción |
|---|---|
| `W` | Modo cable (otra vez para salir) |
| `R` | Girar la pieza mientras la colocas |
| `M` | Mover la pieza seleccionada |
| `Supr` | Borrar la selección |
| `Esc` | Cancelar y quitar la selección |
| `Ctrl` + `Z` / `Ctrl` + `Y` | Deshacer / rehacer |
| `Ctrl` + `A` | Seleccionar todo |
| `Mayús` + arrastrar | Recuadro de selección |
| `Mayús` + clic | Añadir o quitar de la selección |
| `Intro` en el chat | Enviar (`Mayús` + `Intro`: salto de línea) |

## Chat con Claude: piezas desde fichas técnicas, código y dudas

La pestaña **Claude** es un asistente de electrónica integrado en el simulador. Antes tienes que [conectar tu cuenta](#conectar-tu-cuenta-de-claude).

### Añadir piezas nuevas

Pídele una pieza, por ejemplo: *«añade un sensor de CO2 SCD40»*. Claude busca su ficha técnica y propone la pieza: patillaje, límites eléctricos y comportamiento. La web la revisa y, si está bien, aparece el botón **Añadir a la biblioteca**.

### Subir tus propias fichas técnicas

Pulsa **📎 Adjuntar ficha**, **arrastra un PDF** al chat o **pega una imagen**: hasta 4 archivos de 25 MB cada uno (`MAX_UPLOAD_MB`). Claude usa tu documento como fuente principal y la pieza queda **enlazada a tu copia de la ficha**, que verás en sus Propiedades.

Es la forma más fiable de añadir componentes poco comunes, módulos chinos sin documentación online o versiones concretas de un fabricante.

### Código y proyectos

Pídele un programa o un proyecto completo, por ejemplo: *«hazme un termómetro con el DHT22 y la OLED»*. Si responde con código, **Usar este código en el editor** lo pasa a la pestaña Código, listo para ejecutar.

### Dudas de electrónica

Pregúntale qué resistencia poner a un LED, por qué no funciona tu montaje o cómo se usa un integrado. La conversación continúa hasta que pulsas **Nueva conversación**.

> **Privacidad:** dentro de la web, Claude solo puede buscar en internet y leer los archivos que le adjuntas. No puede tocar tus proyectos ni el servidor.

## Pico y ESP32 desde otro equipo (HTTPS)

La Pico y los ESP32 se emulan con una función del navegador (`SharedArrayBuffer`) que solo se permite en conexiones seguras: `https://` o `localhost`.

- **En el mismo equipo** (`http://localhost:8090`) funciona todo.
- **Desde otro equipo** con `http://IP:8090`, el Arduino Uno y Nano funcionan, pero la Pico y los ESP32 piden HTTPS.

**Opción A: excepción en Chrome o Edge** (lo más rápido, para tu red de casa)
1. Abre `chrome://flags/#unsafely-treat-insecure-origin-as-secure` (en Edge, `edge://flags/#…`).
2. Escribe la dirección de la web, por ejemplo `http://192.168.1.50:8090`.
3. Pon **Enabled** y pulsa **Relaunch**. Hay que hacerlo en cada navegador.

**Opción B: HTTPS de verdad**, con [Tailscale](https://tailscale.com/) (función *Serve*) o con un proxy inverso con certificado (Caddy, Nginx Proxy Manager, Traefik…).

> Si usas un proxy inverso, debe mantener las cabeceras `Cross-Origin-Opener-Policy: same-origin` y `Cross-Origin-Embedder-Policy: require-corp` que envía la web. Sin ellas, la Pico y los ESP32 no funcionan.

## Acceso desde fuera de casa

Lo más sencillo y seguro es **no abrir puertos en el router** y usar una red privada como Tailscale (gratuita para uso personal): instálala en el equipo de Gofannon y en tu móvil o portátil, y entra con `http://100.x.y.z:8090`. Su función *Serve* te da además HTTPS.

Si la publicas en internet con tu propio dominio, **pon siempre usuario y contraseña** y usa un proxy inverso con HTTPS. Recuerda que quien entre podrá gastar el uso de tu cuenta de Claude.

## Configuración

Los ajustes están en el archivo `.env`. Después de cambiar algo, ejecuta `docker compose up -d`.

| Ajuste | Qué hace | Por defecto |
|---|---|---|
| `WEB_PORT` | Puerto de la web | `8090` |
| `APP_USER`, `APP_PASS` | Usuario y contraseña (vacíos = sin contraseña) | `admin` / aleatoria |
| `CLAUDE_CODE_OAUTH_TOKEN` | Token de Claude (mejor conectarlo desde la web) | vacío |
| `CHAT_TIMEOUT_MS` | Tiempo máximo de una respuesta del chat | `240000` (4 min) |
| `MAX_UPLOAD_MB` | Tamaño máximo de cada adjunto del chat | `25` |
| `AUTO_LIBS` | `1` = instala las librerías habituales al arrancar | `1` |
| `CPU_LIMIT`, `MEM_LIMIT` | Límite de CPU y memoria del contenedor | `2.0` / `2g` |

## Mantenimiento

Los comandos se escriben dentro de la carpeta de instalación. En Linux y NAS, añade `sudo` si dice «permission denied».

| Comando | Para qué |
|---|---|
| `docker compose ps` | Ver si está en marcha (`healthy` = todo bien) |
| `docker compose logs -f` | Ver el registro en directo |
| `docker compose restart` | Reiniciar |
| `docker compose down` | Parar |
| `docker compose up -d` | Arrancar o aplicar cambios del `.env` |

### Actualizar a una versión nueva

1. Haz una copia de seguridad de `data/` y `.env`.
2. **Con Git:** ejecuta `git pull`. **Sin Git:** borra la carpeta `app/` y copia la de la versión nueva junto con los demás archivos, sin tocar `data/` ni `.env`.
3. Vuelve a ejecutar el instalador: respeta tus ajustes y tus datos.
4. Recarga el navegador sin caché (`Ctrl` + `F5`).

### Copias de seguridad

```bash
docker compose stop
# copia la carpeta data/ y el archivo .env donde quieras
docker compose start
```

Cada proyecto es un archivo en `data/projects/`.

### Desinstalar

```bash
docker compose down --rmi all
```

Después, borra la carpeta. **Esto borra también tus proyectos:** copia antes `data/` si quieres conservarlos.

## Problemas frecuentes

Lo primero, mira el registro: `docker compose logs --tail 100`.

| Síntoma | Solución |
|---|---|
| «No encuentro Docker» / «Docker no responde» | Abre Docker Desktop y espera a que esté listo. En Linux: `sudo systemctl start docker` |
| «permission denied … Docker daemon» | Usa `sudo` o añade tu usuario al grupo `docker` |
| «port is already allocated» | Cambia `WEB_PORT` en `.env` y vuelve a ejecutar el instalador |
| La construcción falla descargando algo | Fallo de red puntual: vuelve a ejecutar el instalador. En algunos NAS hay que añadir DNS (ver abajo) |
| Windows: «la ejecución de scripts está deshabilitada» | `powershell -ExecutionPolicy Bypass -File install.ps1` |
| No sé el usuario y la contraseña | Están en `.env` (`APP_USER`, `APP_PASS`) |
| La Pico o los ESP32 piden HTTPS | [Pico y ESP32 desde otro equipo](#pico-y-esp32-desde-otro-equipo-https) |
| `arduino-cli ✗` en la cabecera | Vuelve a ejecutar el instalador |
| «No such file or directory» con un `#include` | Falta esa librería: **Instalar librería…** |
| «No se pudo iniciar la sesión de Claude Code» | El servidor no tiene internet o un proxy lo bloquea. Usa la opción 2 para conectar Claude |
| La prueba de Claude dice «Authentication error» | Token caducado o revocado: **Desconectar** y conecta de nuevo |
| «Claude tardó demasiado» | Sube `CHAT_TIMEOUT_MS` en `.env` |
| Va lento | La simulación corre en tu navegador: cierra pestañas pesadas y usa Chrome o Edge |

**DNS en algunos NAS:** si la web arranca pero no puede instalar librerías ni usar el chat, añade esto en `docker-compose.yml`, debajo de `restart: unless-stopped` y con la misma sangría, y ejecuta `docker compose up -d`:

```yaml
    dns:
      - 1.1.1.1
      - 9.9.9.9
```

Si nada de esto lo resuelve, [abre una incidencia](https://github.com/Gredix42/Gofannon/issues) con la versión (arriba a la izquierda en la web), tu sistema y las últimas líneas de `docker compose logs --tail 100`.

## Qué no se simula

- El Wi-Fi y el Bluetooth propios de los ESP32. Los módulos externos (ESP-01, HC-05, SIM800L…) sí responden a sus comandos.
- El PIO y el segundo núcleo de la Pico.
- Efectos de alta frecuencia: ruido, interferencias y radiofrecuencia real.
- Las piezas genéricas sin comportamiento propio se pueden colocar y cablear, y se vigila su alimentación, pero no hacen nada más.

Si echas en falta una pieza, **pídesela a Claude en el chat** o súbele su ficha técnica.

## Documentación

- [Guía de instalación (PDF)](Guia-de-instalacion.pdf): instalación en cada sistema, cuenta de Claude, HTTPS, mantenimiento y problemas.
- [Guía de uso (PDF)](Guia-de-uso.pdf): todas las funciones del simulador, con capturas.

También en inglés: [Installation guide](Installation-guide.pdf) · [Usage guide](Usage-guide.pdf).

## Licencia

Gofannon se distribuye con la **[PolyForm Noncommercial License 1.0.0](LICENSE)**.

- ✔ Puedes **usarlo, modificarlo y compartirlo gratis para fines no comerciales**: uso personal, aprendizaje, centros educativos, asociaciones…
- ✘ **No se permite ningún uso comercial**, tampoco de versiones modificadas.
- Los componentes de terceros indicados en [`NOTICE`](NOTICE) mantienen su propia licencia.

*Proyecto independiente, sin relación con Anthropic, Arduino, Raspberry Pi ni Espressif. Los nombres de productos son marcas de sus respectivos propietarios.*

<p align="right"><a href="#readme-top">⬆ Volver arriba</a> · <a href="#english">🇬🇧 Read in English</a></p>
