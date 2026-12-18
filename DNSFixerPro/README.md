# DNS Fixer Pro

A Windows desktop utility for diagnosing DNS and network connectivity. It uses Python 3 and PySide6; diagnostics are read-only. Network repairs are separate actions and require an explicit confirmation plus Windows UAC elevation.

## Safety behavior

- **Safe Diagnosis** runs read-only adapter, DHCP/DNS, resolver, proxy, VPN, firewall, Windows DNS Client, hosts-file, HTTPS-by-IP, captive portal and `registry.npmjs.org` checks.
- It never disables Windows Firewall or edits VPN, proxy, or institutional policy settings.
- **Repair Network** opens individually described repair choices. Each operation requires a warning confirmation; Windows prompts for administrator permission when needed.
- Custom DNS is a separate operation that requires entering one or two IPv4 resolver addresses and explicitly confirming the selected adapter. No custom resolver is applied automatically.
- Winsock/TCP/IP resets are labeled advanced and warn that a reboot may be required. Automatic IPv4/DNS restoration applies only to the selected adapter.
- Before higher-impact repairs the program attempts to save `netsh interface dump` output and create a Windows System Restore checkpoint. Restore-point creation is best effort and may be unavailable; the UI records that limitation. It does not claim it can roll back every repair.
- Every diagnostic and repair is logged under `%LOCALAPPDATA%\DNS Fixer Pro\logs`. Reports can also be exported from the app.

Use the network administrator's approved DNS service on managed or institutional networks. Public resolvers may be blocked by policy. A timeout to a DNS server is evidence of unreachability from this computer, not proof of which upstream device is responsible.

## Run from source

Requires Windows 10/11 and Python 3.10 or later. Open Command Prompt in this folder:

```bat
py -3 -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
python main.py
```

The first install requires access to the configured Python package index. If DNS is broken, the GUI source and offline unit tests remain available, but PySide6/PyInstaller cannot be fetched until package-index connectivity works.

## Build the Windows EXE

Run `build_windows.bat` from Explorer or Command Prompt. It creates an isolated `.venv`, installs requirements and uses PyInstaller to produce:

```text
dist\DNSFixerPro.exe
```

Build the EXE on Windows for Windows. The first build requires package index access. The application itself does not need admin rights for diagnosis. UAC is requested only for the repair action selected by the user.

## Tests

The unit tests do not send network traffic or execute repair commands:

```bat
py -3 -m unittest discover -s tests -v
py -3 -m py_compile dnsfixer_core.py main.py
```

Diagnostics include direct UDP and TCP DNS queries to configured resolvers and `1.1.1.1`/`8.8.8.8`, plus Windows' normal hostname resolution. IP HTTPS checks help distinguish DNS failure from general IP connectivity. Results are diagnostic clues; the app does not override network policy or automatically select a public resolver.

## Current reported incident

The reported Wi-Fi DNS `10.74.66.198`, and public DNS `1.1.1.1` and `8.8.8.8`, have timed out; npm reports `ENOTFOUND registry.npmjs.org`. Run Safe Diagnosis on the affected machine to capture fresh results. If DNS/port 53 fails for every resolver but HTTPS-by-IP works, provide the report to the network administrator and ask whether the network requires an approved resolver, VPN, or authentication. Do not assume public DNS is permitted.
