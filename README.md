# ⟐ wupdate

**Beautiful CLI wrapper for Windows updates & package management via `winget`** — eDEX-UI inspired terminal interface.

## Features

- 🔍 **Search & Install** — search `winget` packages (like `flatpak search`), inspect details, and install directly (`Esc` to return to main menu)
- ⬆️ **Update All** — upgrade all outdated packages at once
- ☰ **Select Packages** — interactively pick specific packages to update
- 🛡️ **gsudo Elevation** — caches admin credentials once per session to skip repeated UAC prompts
- 📉 **Silent & Minimized** — installers run with `--silent` and minimized in the taskbar so they don't steal focus
- 🌐 **3D Spinning Globe + Status Panel** — live rotating Earth (`WORLD VIEW`) alongside an animated progress panel (`UPDATE STATUS`)

## Installation

```bash
git clone https://github.com/fenzseer/wupdate.git
cd wupdate
npm install
npm link
```

## Usage

```bash
wupdate
```

## Controls

- **Arrow keys** — Navigate menus
- **Space** — Toggle package selection (multi-select mode)
- **Enter** — Confirm selection
- **Esc** — Return to main menu (during search / package inspection)
- **Ctrl+C** — Exit gracefully

## Requirements

- Windows 10/11
- [winget](https://aka.ms/getwinget) (Windows Package Manager)
- Node.js 18+
- Optional: [gsudo](https://github.com/gerardog/gsudo) (to skip repeated UAC prompts)
