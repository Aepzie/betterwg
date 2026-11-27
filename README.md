# betterwg

A better front end for [WireGuard](https://www.wireguard.com/) on Windows.

betterwg does not replace WireGuard. It drives the official WireGuard for Windows install and puts a different window in front of it, with an encrypted key vault, a kill switch that survives a dropped tunnel, and live traffic telemetry.

> **Status: alpha.** The vault, config parser, address maths and UI are covered by tests and have been exercised by hand. Tunnel control, the kill switch and the WireGuard takeover have not yet been verified end to end on a live tunnel. Try it on a machine you can afford to take offline, and read [Recovery](#recovery) first.

## Features

- **Encrypted vault.** Private keys and preshared keys are sealed with a master password. Stored configs contain only `<vault>` references.
- **Kill switch.** Windows Firewall rules block everything that is not inside the tunnel or headed to the WireGuard endpoint. The rules hold when the tunnel crashes and when betterwg is closed.
- **Live dial and graph.** The ring around the power button moves with the traffic through the tunnel; a scope shows the last 90 seconds of down and up.
- **Config management.** Import `.conf` files by dialog or drag and drop, edit them as text, generate keypairs, export with keys.
- **Reconnect on boot** (per tunnel). A tunnel that was connected at shutdown comes back at startup.
- **Takeover.** Starting WireGuard from the Start menu opens betterwg instead. On by default, can be switched off.
- **Sees other tunnels.** Tunnels started outside betterwg are listed and can be stopped.

## Requirements

- Windows 10 or 11, x64
- [WireGuard for Windows](https://www.wireguard.com/install/)
- Administrator rights, to control tunnel services and firewall rules

## Install

Installers will be attached to [releases](https://github.com/Aepzie/betterwg/releases) once there is one. Until then, build from source.

## Build from source

Needs [Node.js](https://nodejs.org/) 22 or newer. The launcher and icon are compiled with the C# compiler that ships with Windows, so nothing else has to be installed.

```powershell
npm install
npm run dev
```

Run the terminal as administrator, or use the "Restart as administrator" button in the app.

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the app with hot reload |
| `npm run ui` | Run only the UI in a browser against simulated data, no admin needed |
| `npm test` | Unit tests |
| `npm run build` | Typecheck and build into `out/` |
| `npm run dist` | Build the Windows installer into `dist/` |

## How it works

### Driving WireGuard

Tunnels run as ordinary WireGuard tunnel services. betterwg calls `wireguard.exe /installtunnelservice` and `/uninstalltunnelservice` to start and stop them, and reads live state from `wg.exe show all dump`.

### The vault

```
master password ──scrypt──▶ key-encryption key
key-encryption key ──AES-256-GCM──▶ wraps a random 256-bit data key
data key ──AES-256-GCM──▶ one sealed entry per tunnel, bound to its id
```

- scrypt runs with N = 2^17, r = 8, p = 1.
- Changing the master password re-wraps the data key; entries are untouched.
- A tampered or swapped entry fails authentication instead of decrypting.
- There is no recovery. If the master password is lost, the keys are gone.

Files live in `%APPDATA%\betterwg`: `vault.json` (encrypted keys), `tunnels.json` (configs without keys), `settings.json`.

### Connecting

WireGuard needs a config file with the key in plain text. betterwg writes it to `%ProgramData%\betterwg\run`, a directory only SYSTEM and Administrators can read, and overwrites and deletes it as soon as the tunnel is up.

With **Reconnect on boot** turned on for a tunnel, that file stays in place while the tunnel is connected, so Windows can start it without the vault. That is the trade: the key is on disk, readable by SYSTEM and Administrators, for as long as the tunnel is connected.

### The kill switch

Three outbound block rules in Windows Firewall, in the group `betterwg`. A packet is dropped when its local address is not one of the tunnel's own addresses **and** its remote address is not the WireGuard endpoint (or, optionally, the local network). DNS on port 53 is blocked from any address but the tunnel's.

The rules do not reference adapters, so they keep working when the tunnel adapter disappears or a new network is plugged in.

- Armed when you connect, lifted when you disconnect yourself.
- If the tunnel drops on its own, the rules stay and the machine is offline until you reconnect or press **Release**.
- With a split tunnel, traffic outside the tunnel is blocked too. That is what a kill switch is.
- The endpoint is pinned to its resolved IP address while armed. If the server's address changes, connect once from the app.
- Windows Firewall has to be enabled on all profiles.

### Administrator rights without a prompt on every start

Everything betterwg does needs administrator rights. The installer puts it under Program Files, and the first start asks once through UAC. That elevated run registers a scheduled task named `betterwg` that starts the app with the highest privileges of your account. From then on a normal start triggers the task and no prompt appears.

The task is only registered for an install under Program Files, where ordinary programs cannot replace what it runs. The uninstaller removes it.

### Takeover

The first time betterwg runs with administrator rights it puts itself in front of WireGuard. From then on, starting WireGuard opens betterwg. This can be switched off under Settings → WireGuard, which restores the original layout.

WireGuard is a native program, so there is nothing to patch the way a client mod patches an Electron app. Instead the front door is swapped:

- `wireguard.exe` becomes a small launcher. Started without arguments it opens betterwg; started with arguments it hands over to the real WireGuard.
- The real WireGuard stays next to it as `wireguard.orig.exe`.
- WireGuard's manager service is removed, which switches off its window, tray icon and **automatic updates**. Existing tunnel services are pointed at the original.

A WireGuard update or repair puts its own `wireguard.exe` back. betterwg notices the next time it starts and takes over again.

## Recovery

If the kill switch leaves you offline and the app is not an option, remove the rules from an administrator PowerShell:

```powershell
Remove-NetFirewallRule -Group betterwg
```

To undo the takeover by hand, from an administrator PowerShell:

```powershell
cd "$env:ProgramFiles\WireGuard"
Remove-Item wireguard.exe, betterwg.launch
Rename-Item wireguard.orig.exe wireguard.exe
.\wireguard.exe /installmanagerservice
```

Reinstalling WireGuard has the same effect.

## Project layout

```
src/main/        Electron main process
  core.ts          application logic and state
  vault.ts         encrypted key store
  conf.ts          WireGuard config parsing, key handling
  wireguard.ts     wireguard.exe / wg.exe
  killswitch.ts    firewall rules
  ipranges.ts      address range maths for the rules
  takeover.ts      swapping wireguard.exe for the launcher
src/preload/     the bridge exposed to the UI
src/renderer/    React UI
src/shared/      types shared by all three
scripts/         launcher source and asset build
test/            unit tests
```

## Security

See [SECURITY.md](SECURITY.md) for how to report a vulnerability.

## Disclaimer

betterwg is an independent project and is not affiliated with or endorsed by the WireGuard project. "WireGuard" is a registered trademark of Jason A. Donenfeld.

## License

[MIT](LICENSE)
