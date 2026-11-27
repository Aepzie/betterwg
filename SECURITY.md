# Security

betterwg handles private keys and changes firewall rules, so security reports are taken seriously.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private reporting instead:
**Security → Report a vulnerability** on the [repository page](https://github.com/Aepzie/betterwg/security/advisories/new).

Include what you found, how to reproduce it, and which version or commit you tested.

## In scope

- Anything that exposes key material outside the vault beyond what the README describes
- Ways to weaken or bypass the vault encryption
- Traffic leaving the machine while the kill switch is armed
- Privilege escalation through betterwg, its launcher, or the files it writes

## Known trade-offs

These are documented behaviour, not vulnerabilities:

- While a tunnel is being connected, and for as long as it stays connected with "Reconnect on boot" on, its config with the private key is readable by SYSTEM and Administrators.
- Anyone with administrator rights on the machine can read a running tunnel's key from WireGuard itself.
- With the takeover active, WireGuard no longer updates itself.
