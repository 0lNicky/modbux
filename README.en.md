# ModKit

English | [正體中文](./README.md)

> A fork of [ploxc/modbux](https://github.com/ploxc/modbux) by [ploxc](https://github.com/ploxc).

## Let an AI agent install it

Paste this into Claude Code, Codex, Antigravity or any agent that can run shell commands:

````text
Install ModKit from its latest release at https://github.com/0lNicky/modkit/releases
and connect it to yourself as an MCP server. Do these in order, and stop at step 2.
Do not build from source.

1. Download the installer for my OS and CPU from the latest release, and install it:
   macOS .dmg (arm64 for Apple silicon, x64 for Intel), Windows x64-setup.exe, Linux
   .deb or .AppImage. For example: gh release download -R 0lNicky/modkit --pattern "*arm64.dmg"
   On macOS, run xattr -dr com.apple.quarantine /Applications/ModKit.app before starting it.
   Then start ModKit.
2. Ask me to open the ModKit window, press the settings button on the Home screen,
   open the MCP page and switch "Enable MCP" on. It is off by default and only I can
   switch it. Leave "Allow writes to devices" off unless I say otherwise. Wait for me.
3. Read the token from mcp.json in ModKit's user data directory:
   macOS ~/Library/Application Support/ModKit, Windows %APPDATA%\ModKit,
   Linux ~/.config/ModKit.
4. Register the MCP server in the client you are running in.
   - Claude Code:
     claude mcp add --transport http modkit http://127.0.0.1:15502/mcp --header "Authorization: Bearer <token>"
   - A client without HTTP headers (Codex and others): ask me to copy the stdio command
     shown on the same MCP page ("Any client that starts a stdio server") and register
     it. It reads the token from mcp.json by itself.
5. Check it: call the tool server_list. An error that starts with "ModKit endpoint:"
   means the stdio bridge could not use ModKit's HTTP endpoint; the text after it is
   the reason. A refused connection means ModKit is not running or MCP is not enabled;
   401 means the token is wrong.
6. Tell me what I can ask you now. The MCP prompts take a pasted point table:
   point_table_to_client reads the device, point_table_to_simulator builds a simulated
   server, closed_loop_test checks both against each other. Scanning unit IDs and
   registers, polling and reading work without writes. Writing to a device needs
   "Allow writes to devices".
````

The details are in [docs/mcp.md](docs/mcp.md) and the [user manual (正體中文)](docs/manual/README.md).

<img src="./resources/icon.png" alt="Logo" width="60" />

[![Release](https://img.shields.io/github/v/release/0lNicky/modkit?color=5b9279)](https://github.com/0lNicky/modkit/releases)
[![Downloads](https://img.shields.io/github/downloads/0lNicky/modkit/total?color=5b9279&label=downloads)](https://github.com/0lNicky/modkit/releases)
[![License](https://img.shields.io/github/license/0lNicky/modkit?color=5b9279)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-5b9279)

## An Open Source Modbus Client & Server Simulation Tool for Windows, macOS and Linux

ModKit handles Modbus TCP, RTU and RTU over TCP, lets you assign datatypes to registers, scan for addresses and data, simulate servers for testing, and actually _understand_ what you're reading, all in one app.

## Download

**[Download the latest release](https://github.com/0lNicky/modkit/releases/latest)**

Installers for Windows, and for macOS on both Apple silicon and Intel. Linux gets a `.deb`
and an `.AppImage`, x64 and arm64.

**[Read the user manual (正體中文)](docs/manual/README.md)**, **[read the MCP documentation](docs/mcp.md)**, and the
[upstream documentation](https://ploxc.com/modbux/docs/latest/getting-started) for the rest of the app.

## Features

**Client Mode:**

- Decode every common data type: int16/32/64, uint16/32/64, float, double, bitmap, timestamps (`UNIX` and IEC 870-5 `DATETIME`) and UTF-8 strings; UTF-8 is read-only, the write dialog does not write it
- Bitmap detail panel: expandable 16-bit view with per-bit toggles, color coding, invert, and inline comments
- Advanced mode: see all numeric data type interpretations simultaneously
- Read groups: define each request yourself (register type, start address, length), read and poll all of them, and see each one succeed, answer an exception or time out
- `Group from mapping`: make the read groups from the mapped registers
- Scan Unit IDs and register ranges, watching the grid fill as the scan walks
- Unit scans distinguish data, ordinary exceptions, gateway errors and silence. Neither
  gateway exceptions 10 and 11 nor silence establish whether the target exists.
- Four byte/word orders (`ABCD`, `CDAB`, `BADC`, `DCBA`: swap registers and swap bytes within registers), set per read group
- Scaling factors and linear interpolation
- Modbus TCP (with hostname/IP) and RTU support with automatic COM port discovery
- RTU over TCP for serial-to-Ethernet gateways that carry encapsulated RTU frames
- Transaction log (up to 1,000 entries with raw hex frames, latency, and CSV export)
- Undo / Redo (up to 100 steps)
- Configuration save/load (JSON)

**Server Mode:**

- Modbus TCP and RTU server modes (serial port, USB converters, socat virtual pairs)
- Simulate up to 10 Modbus TCP servers at once on different ports
- The full Unit ID range the protocol allows, 0-255, on every server
- The same data types as the client: numeric registers, bitmap, UTF-8 strings, Unix timestamps and IEC 870-5 datetime
- Static or random value generation with configurable intervals
- Time-based generators for Unix/datetime that output the current system time
- DateTimePicker with UTC toggle for setting exact timestamps
- Redesigned booleans: individual address rows with toggle circles, inline comments, and hover-to-delete
- Fault injection rules (up to 32 rules per server: Modbus exceptions, `no_response`, or response `delay`, with `everyNth` and `forSeconds` options)
- Configuration save/load and full project save/load (`Save project` / `Open project`, JSON)
- Instant auto-start

**Split Mode:**

- Run client and server simultaneously in separate windows
- Server opens in a second window, main window becomes the client
- Connect to your own server via `127.0.0.1` for local testing
- Great for learning Modbus hands-on or developing both sides of a communication simultaneously

**MCP Server:**

- Built-in Model Context Protocol (MCP) server on `http://127.0.0.1:15502/mcp` (Streamable HTTP with Bearer token) and `stdio` bridge (`out/main/mcpStdio.js`)
- 33 tools, 7 resources, and 4 prompts for driving the client and the server from an AI agent
- Write protection gate (`Allow writes to devices` switch in Settings)

**State Persistence:**

- Client and server configuration (connection, read settings, register mapping, servers and their registers) saves automatically between sessions
- Connection and polling state, read values, the transaction log, fault rules and undo history do not; see chapter 7 of the [user manual](docs/manual/README.md)

## UI

![ModKit Client UI](./resources/modkit-client.png)

## Pro Tip: Let AI Do the Boring Stuff

Saved configs are JSON. Show Claude or ChatGPT a few example registers, paste your device documentation, ask it to complete the mapping. Load it back into ModKit, done. Welcome to 2026.

## Installation

**Coming from Modbux:** ModKit starts without the setup Modbux saved, and it does not open
configuration files saved by Modbux 2.0.0 or later. Modbux's update notice does not announce
ModKit either, so download it from the releases page.

### Windows

Download the `.exe` file from [releases](https://github.com/0lNicky/modkit/releases).

⚠️ **SmartScreen warning**: Click "More info" → "Run anyway"

### macOS

Download the `.dmg` file from [releases](https://github.com/0lNicky/modkit/releases). Pick `arm64` for Apple silicon and `x64` for Intel.

**macOS 12 or newer.** Modbux 2.3 moved to Electron 41, which does not run on Catalina or
Big Sur. Modbux 2.2.1 still does, and stays on the [upstream releases page](https://github.com/ploxc/modbux/releases).

⚠️ **Before the first launch**: ModKit has no Apple developer signature, so macOS blocks the downloaded app.
After dragging ModKit into Applications, run this in Terminal:

```bash
xattr -dr com.apple.quarantine /Applications/ModKit.app
```

### Linux

Download the `.deb` or the `.AppImage` from [releases](https://github.com/0lNicky/modkit/releases), x64 or arm64. Building from source
works too, see [Build It Yourself](#build-it-yourself).

Two things on Linux need a permission the app cannot give itself, and ModKit asks about
both rather than failing quietly:

- **Port 502** is reserved for root, so the server would start somewhere else. Opening the
  server view offers to lower the floor, until reboot or for good.
- **Serial ports** belong to a group, usually `dialout`, and a user outside it cannot open
  one. The port is still listed, so nothing looks wrong until the connection is refused.
  Selecting RTU offers to add you, and offers to log you out afterwards, since a session
  keeps the groups it was given at login.

Both show the exact command before running it, and ask for your password through PolicyKit,
so ModKit never sees it. Inside Flatpak or Snap it hands you the command instead. The
commands are under [Build It Yourself](#build-it-yourself) if you would rather run them
yourself.

## Build It Yourself

ModKit is an Electron application built with React, TypeScript, and Material-UI.

### Prerequisites

- Node.js (LTS version recommended)
- Yarn package manager

### Setup

**Clone and install dependencies:**

```bash
git clone https://github.com/0lNicky/modkit.git
cd modkit
yarn
```

### Development

**Run the app in development mode:**

```bash
yarn dev
```

### Testing

**Run unit tests:**

```bash
yarn test
```

**Run unit tests in watch mode:**

```bash
yarn test:watch
```

**Run E2E tests:**

```bash
yarn test:e2e
```

**Run everything this platform can:**

```bash
yarn test:all:mac
yarn test:all:windows
yarn test:all:linux
```

Lint, typecheck, unit tests, both e2e modes, the screenshots and the scan
measurement, and the hardware specs on every platform (they skip without a
board). Linux adds the port 502 modal, which is the one step that waits for a
person. `yarn verify` is the shorter one to run before pushing: lint, typecheck,
unit tests and e2e.

**Run E2E tests against a packaged build:**

```bash
yarn test:e2e:packaged
```

This builds, packages with `electron-builder --dir`, and runs the same specs
against the binary in `dist/` instead of the `out/` bundle. It is the only way
to catch problems that exist solely in the packaged app — most importantly a
runtime dependency that sits in `devDependencies`, since only `dependencies` are
packed into `app.asar` while a normal run resolves everything from the repo's
`node_modules`.

Packaged runs use a throwaway user-data directory, so they never touch the
config of an installed ModKit.

On macOS and Linux the socat specs run as well; on Windows they are skipped,
because socat is unavailable there.

**Run the hardware E2E tests:**

```bash
yarn test:e2e:hardware
```

These are left out of the normal runs. They talk to an Arduino running
`tools/arduino/iem3000.ino` over a serial port, and they find the board by its
USB vendor ID rather than asking, so the run is unattended and skips itself when
no board is attached.

### Build

**Create a distributable package for your platform:**

```bash
# For Windows
yarn build:win

# For macOS
yarn build:mac

# For Linux
yarn build:linux
```

> **Linux notes:**
>
> The default Modbus port (502) requires elevated access. ModKit notices this on startup and
> offers to fix it for you — it shows the exact command and asks for your password through
> PolicyKit. To do it by hand instead:
>
> ```bash
> sudo sysctl net.ipv4.ip_unprivileged_port_start=502
> ```
>
> To persist across reboots:
>
> ```bash
> echo 'net.ipv4.ip_unprivileged_port_start=502' | sudo tee /etc/sysctl.d/50-unprivileged-ports.conf
> sudo sysctl --system
> ```
>
> Serial ports belong to a group, usually `dialout`. ModKit offers this one too, when you
> select RTU, and reads the group off the device rather than assuming the name. By hand:
>
> ```bash
> sudo usermod -aG dialout $USER
> ```
>
> Log out and back in for it to take effect: a session keeps the groups it was given at
> login, so the file changes immediately and the session does not.

## Contributing

Report a bug or request a feature in the [issues on 0lNicky/modkit](https://github.com/0lNicky/modkit/issues). To contribute code, open a pull request into `develop`. See [CONTRIBUTING.md](CONTRIBUTING.md) for the rules.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Third-Party Software

This software uses open-source packages with permissive licenses (MIT, ISC, Apache-2.0, BSD).
All third-party licenses are included in the distributed application.
