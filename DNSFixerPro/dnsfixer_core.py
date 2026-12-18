"""Windows network diagnostics and explicit, logged DNS repair operations."""
from __future__ import annotations

import base64
import ctypes
import datetime as dt
import ipaddress
import json
import logging
import os
import random
import re
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import winreg
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable

APP_NAME = "DNSFixerPro"
REGISTRY_DOMAIN = "registry.npmjs.org"
PUBLIC_DNS = ("1.1.1.1", "8.8.8.8")
ALLOWED_REPAIRS = {
    "flush_dns",
    "renew_dhcp",
    "automatic_dhcp_dns",
    "custom_dns",
    "reset_winsock",
    "reset_tcpip",
}


def app_data_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    path = Path(base) / APP_NAME
    path.mkdir(parents=True, exist_ok=True)
    return path


def configure_logging() -> Path:
    log_dir = app_data_dir() / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    path = log_dir / "dnsfixer.log"
    if not logging.getLogger().handlers:
        logging.basicConfig(
            filename=path,
            level=logging.INFO,
            format="%(asctime)s %(levelname)s %(message)s",
            encoding="utf-8",
        )
    return path


@dataclass
class AdapterInfo:
    alias: str
    description: str = ""
    status: str = "Unknown"
    interface_guid: str = ""
    ipv4: list[str] = field(default_factory=list)
    ipv6: list[str] = field(default_factory=list)
    subnet_masks: list[str] = field(default_factory=list)
    gateways: list[str] = field(default_factory=list)
    dhcp_enabled: bool | None = None
    dhcp_servers: list[str] = field(default_factory=list)
    dns_servers: list[str] = field(default_factory=list)
    dhcp_dns_servers: list[str] = field(default_factory=list)
    manual_dns_servers: list[str] = field(default_factory=list)
    source: str = "Windows network configuration"

    @property
    def active(self) -> bool:
        return self.status.lower() in {"up", "connected"} or bool(self.ipv4 or self.ipv6)


def _windows_hidden_flag() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0


def run_command(args: list[str], timeout: float = 15, **kwargs: Any) -> subprocess.CompletedProcess[str]:
    """Run a read-only or explicitly requested command without opening a console."""
    return subprocess.run(
        args,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        creationflags=_windows_hidden_flag(),
        **kwargs,
    )


def run_powershell(script: str, timeout: float = 15) -> subprocess.CompletedProcess[str]:
    return run_command(
        ["powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
        timeout=timeout,
    )


def _registry_dns_by_ipv4() -> dict[str, dict[str, Any]]:
    """Read lease/manual DNS values as a fallback when NetTCPIP cmdlets are blocked."""
    found: dict[str, dict[str, Any]] = {}
    root = r"SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces"
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, root) as base:
            count = winreg.QueryInfoKey(base)[0]
            for i in range(count):
                guid = winreg.EnumKey(base, i)
                try:
                    with winreg.OpenKey(base, guid) as key:
                        vals: dict[str, Any] = {}
                        for name in ("DhcpIPAddress", "IPAddress", "DhcpNameServer", "NameServer", "EnableDHCP", "DhcpDefaultGateway"):
                            try:
                                vals[name] = winreg.QueryValueEx(key, name)[0]
                            except OSError:
                                vals[name] = None
                        ips = vals.get("IPAddress") or []
                        if isinstance(ips, str):
                            ips = [ips]
                        candidates = [vals.get("DhcpIPAddress"), *ips]
                        for address in candidates:
                            if address:
                                found[str(address)] = {
                                    "guid": guid,
                                    "dhcp": vals.get("EnableDHCP") == 1,
                                    "dhcp_dns": _split_addresses(vals.get("DhcpNameServer")),
                                    "manual_dns": _split_addresses(vals.get("NameServer")),
                                    "dhcp_gateway": _split_addresses(vals.get("DhcpDefaultGateway")),
                                }
                except OSError:
                    continue
    except OSError:
        logging.exception("Could not read adapter registry DNS metadata")
    return found


def _split_addresses(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        raw = " ".join(map(str, value))
    else:
        raw = str(value)
    # ipconfig annotates addresses inline, e.g. 192.168.1.20(Preferred).
    raw = re.sub(r"\s*\((?:preferred|deprecated)\)", "", raw, flags=re.IGNORECASE)
    result: list[str] = []
    for part in re.split(r"[\s,;]+", raw.strip()):
        if not part:
            continue
        try:
            result.append(str(ipaddress.ip_address(part.split("%")[0])))
        except ValueError:
            continue
    return result


def _normalize_ps_adapter(item: dict[str, Any], registry: dict[str, dict[str, Any]]) -> AdapterInfo:
    ipv4 = _split_addresses(item.get("IPv4"))
    ipv6 = _split_addresses(item.get("IPv6"))
    reg: dict[str, Any] = {}
    guid = str(item.get("Guid") or item.get("InterfaceGuid") or "")
    if guid:
        g = guid.strip("{}").lower()
        for entry in registry.values():
            if str(entry.get("guid", "")).strip("{}").lower() == g:
                reg = entry
                break
    if not reg:
        for address in ipv4:
            if address in registry:
                reg = registry[address]
                break
    dhcp_state = item.get("DhcpEnabled")
    if isinstance(dhcp_state, str):
        dhcp_state = dhcp_state.lower() in {"enabled", "true", "yes"}
    if dhcp_state is None:
        dhcp_state = reg.get("dhcp")
    dhcp_dns = _split_addresses(item.get("DhcpDns") or reg.get("dhcp_dns"))
    manual_dns = _split_addresses(item.get("ManualDns") or reg.get("manual_dns"))
    dns = _split_addresses(item.get("DnsServers")) or manual_dns or dhcp_dns
    return AdapterInfo(
        alias=str(item.get("Alias") or item.get("Name") or "Unknown adapter"),
        description=str(item.get("Description") or ""),
        status=str(item.get("Status") or "Unknown"),
        interface_guid=guid or str(reg.get("guid") or ""),
        ipv4=ipv4,
        ipv6=ipv6,
        subnet_masks=_split_addresses(item.get("SubnetMask")),
        gateways=_split_addresses(item.get("Gateway") or reg.get("dhcp_gateway")),
        dhcp_enabled=dhcp_state if isinstance(dhcp_state, bool) else None,
        dhcp_servers=_split_addresses(item.get("DhcpServer")),
        dns_servers=dns,
        dhcp_dns_servers=dhcp_dns,
        manual_dns_servers=manual_dns,
        source=str(item.get("Source") or "Windows network configuration"),
    )


def _powershell_adapters(registry: dict[str, dict[str, Any]]) -> list[AdapterInfo]:
    script = r"""
$ErrorActionPreference='Stop'
$result = @()
foreach ($cfg in (Get-NetIPConfiguration -ErrorAction Stop)) {
  $idx = $cfg.InterfaceIndex
  $ipif = Get-NetIPInterface -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue
  $dns4 = Get-DnsClientServerAddress -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue
  $dns6 = Get-DnsClientServerAddress -InterfaceIndex $idx -AddressFamily IPv6 -ErrorAction SilentlyContinue
  $net = $cfg.NetAdapter
  $allDns = @()
  if ($dns4) { $allDns += @($dns4.ServerAddresses) }
  if ($dns6) { $allDns += @($dns6.ServerAddresses) }
  $result += [pscustomobject]@{
    Alias = [string]$cfg.InterfaceAlias
    Description = [string]$net.InterfaceDescription
    Status = [string]$net.Status
    Guid = [string]$net.InterfaceGuid
    IPv4 = @($cfg.IPv4Address | ForEach-Object { $_.IPAddress })
    IPv6 = @($cfg.IPv6Address | ForEach-Object { $_.IPAddress })
    SubnetMask = @($cfg.IPv4Address | ForEach-Object {
      $p = [int]$_.PrefixLength
      $m = if ($p -eq 0) { [int64]0 } else { ([math]::Pow(2, $p) - 1) -shl (32 - $p) }
      '{0}.{1}.{2}.{3}' -f (($m -shr 24) -band 255), (($m -shr 16) -band 255), (($m -shr 8) -band 255), ($m -band 255)
    })
    Gateway = @($cfg.IPv4DefaultGateway | ForEach-Object { $_.NextHop }) + @($cfg.IPv6DefaultGateway | ForEach-Object { $_.NextHop })
    DhcpEnabled = [string]$ipif.Dhcp
    DhcpServer = @()
    DnsServers = @($allDns | Where-Object { $_ } | Select-Object -Unique)
    Source = 'Get-NetIPConfiguration / Get-DnsClientServerAddress'
  }
}
$result | ConvertTo-Json -Depth 6 -Compress
"""
    try:
        completed = run_powershell(script, timeout=12)
    except (OSError, subprocess.TimeoutExpired) as exc:
        logging.info("PowerShell adapter query unavailable: %s", exc)
        return []
    if completed.returncode != 0 or not completed.stdout.strip():
        logging.info("PowerShell adapter query returned no data: %s", completed.stderr.strip())
        return []
    try:
        raw = json.loads(completed.stdout.strip().splitlines()[-1])
    except (json.JSONDecodeError, IndexError):
        logging.warning("Could not parse PowerShell adapter JSON")
        return []
    rows = raw if isinstance(raw, list) else [raw]
    return [_normalize_ps_adapter(row, registry) for row in rows if isinstance(row, dict)]


def parse_ipconfig_all(text: str, registry: dict[str, dict[str, Any]] | None = None) -> list[AdapterInfo]:
    """Fallback parser for English Windows ipconfig /all output; testable without Windows APIs."""
    registry = registry or {}
    blocks: list[tuple[str, list[str]]] = []
    current_name: str | None = None
    current_lines: list[str] = []
    for line in text.splitlines():
        match = re.match(r"^\s*(?:(?:Wireless LAN|Ethernet|Tunnel|PPP|Bluetooth|Unknown)\s+)?adapter\s+(.+):\s*$", line, re.I)
        if match:
            if current_name is not None:
                blocks.append((current_name, current_lines))
            current_name, current_lines = match.group(1).strip(), []
        elif current_name is not None:
            current_lines.append(line.rstrip())
    if current_name is not None:
        blocks.append((current_name, current_lines))

    results: list[AdapterInfo] = []
    labels = {
        "ipv4": re.compile(r"IPv4 Address[^:]*:\s*(.+)$", re.I),
        "ipv6": re.compile(r"IPv6 Address[^:]*:\s*(.+)$", re.I),
        "subnet": re.compile(r"Subnet Mask[^:]*:\s*(.+)$", re.I),
        "gateway": re.compile(r"Default Gateway[^:]*:\s*(.*)$", re.I),
        "dhcp_server": re.compile(r"DHCP Server[^:]*:\s*(.+)$", re.I),
        "dhcp": re.compile(r"DHCP Enabled[^:]*:\s*(.+)$", re.I),
        "dns": re.compile(r"DNS Servers[^:]*:\s*(.*)$", re.I),
        "description": re.compile(r"Description[^:]*:\s*(.+)$", re.I),
        "status": re.compile(r"Media State[^:]*:\s*(.+)$", re.I),
    }
    for alias, lines in blocks:
        values: dict[str, list[str]] = {key: [] for key in labels}
        collecting_dns = False
        for line in lines:
            matched = False
            for key, pattern in labels.items():
                found = pattern.search(line)
                if found:
                    collecting_dns = key == "dns"
                    value = found.group(1).strip()
                    if value:
                        values[key].append(value)
                    matched = True
                    break
            if matched:
                continue
            if collecting_dns:
                continuation = line.strip()
                if continuation and re.fullmatch(r"[0-9a-fA-F:.%]+", continuation):
                    values["dns"].append(continuation)
                elif continuation:
                    collecting_dns = False

        ipv4 = _split_addresses(values["ipv4"])
        ipv6 = _split_addresses(values["ipv6"])
        reg = {}
        for ip in ipv4:
            if ip in registry:
                reg = registry[ip]
                break
        manual_dns = _split_addresses(reg.get("manual_dns"))
        dhcp_dns = _split_addresses(reg.get("dhcp_dns"))
        dns = _split_addresses(values["dns"]) or manual_dns or dhcp_dns
        dhcp_raw = values["dhcp"][-1].strip().lower() if values["dhcp"] else ""
        dhcp_enabled = (dhcp_raw.startswith("yes") or dhcp_raw.startswith("enabled")) if dhcp_raw else reg.get("dhcp")
        status = "Up" if ipv4 or ipv6 else ("Disconnected" if values["status"] else "Unknown")
        results.append(
            AdapterInfo(
                alias=alias,
                description=values["description"][0] if values["description"] else "",
                status=status,
                interface_guid=str(reg.get("guid") or ""),
                ipv4=ipv4,
                ipv6=ipv6,
                subnet_masks=_split_addresses(values["subnet"]),
                gateways=_split_addresses(values["gateway"]),
                dhcp_enabled=dhcp_enabled if isinstance(dhcp_enabled, bool) else None,
                dhcp_servers=_split_addresses(values["dhcp_server"]),
                dns_servers=dns,
                dhcp_dns_servers=dhcp_dns,
                manual_dns_servers=manual_dns,
                source="ipconfig /all + adapter registry fallback",
            )
        )
    return results


def detect_adapters() -> list[AdapterInfo]:
    registry = _registry_dns_by_ipv4()
    adapters = _powershell_adapters(registry)
    if adapters:
        return sorted(adapters, key=lambda a: (not a.active, a.alias.casefold()))
    try:
        output = run_command(["ipconfig.exe", "/all"], timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired) as exc:
        logging.exception("Could not read Windows adapter details")
        return [AdapterInfo(alias="Detection unavailable", status="Unknown", source=str(exc))]
    adapters = parse_ipconfig_all(output, registry)
    return sorted(adapters, key=lambda a: (not a.active, a.alias.casefold()))


def is_admin() -> bool:
    if os.name != "nt":
        return False
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def build_dns_query(domain: str, query_id: int | None = None) -> tuple[int, bytes]:
    """Create a standard recursive A-record query packet."""
    qid = query_id if query_id is not None else random.SystemRandom().randrange(0, 65536)
    labels = domain.rstrip(".").split(".")
    encoded = b"".join(bytes((len(label.encode("idna")),)) + label.encode("idna") for label in labels) + b"\x00"
    header = struct.pack("!HHHHHH", qid, 0x0100, 1, 0, 0, 0)
    question = encoded + struct.pack("!HH", 1, 1)
    return qid, header + question


def parse_dns_header(packet: bytes, expected_id: int | None = None) -> dict[str, int | bool]:
    if len(packet) < 12:
        raise ValueError("DNS response is shorter than its 12-byte header")
    qid, flags, qd, an, ns, ar = struct.unpack("!HHHHHH", packet[:12])
    if expected_id is not None and qid != expected_id:
        raise ValueError("DNS response transaction ID did not match")
    return {
        "id": qid,
        "is_response": bool(flags & 0x8000),
        "truncated": bool(flags & 0x0200),
        "rcode": flags & 0x000F,
        "questions": qd,
        "answers": an,
        "authority": ns,
        "additional": ar,
    }


def _query_udp(server: str, domain: str, timeout: float = 2.0) -> dict[str, Any]:
    qid, query = build_dns_query(domain)
    family = socket.AF_INET6 if ":" in server else socket.AF_INET
    sock = socket.socket(family, socket.SOCK_DGRAM)
    sock.settimeout(timeout)
    try:
        sock.sendto(query, (server, 53))
        packet, _peer = sock.recvfrom(4096)
        header = parse_dns_header(packet, qid)
        return {"reachable": header["is_response"], "resolved": header["is_response"] and header["rcode"] == 0 and header["answers"] > 0, **header, "bytes": len(packet)}
    finally:
        sock.close()


def _recv_exact(sock: socket.socket, count: int) -> bytes:
    chunks = bytearray()
    while len(chunks) < count:
        data = sock.recv(count - len(chunks))
        if not data:
            raise ConnectionError("DNS TCP connection closed before a full response arrived")
        chunks.extend(data)
    return bytes(chunks)


def _query_tcp(server: str, domain: str, timeout: float = 2.0) -> dict[str, Any]:
    qid, query = build_dns_query(domain)
    family = socket.AF_INET6 if ":" in server else socket.AF_INET
    with socket.socket(family, socket.SOCK_STREAM) as sock:
        sock.settimeout(timeout)
        sock.connect((server, 53))
        sock.sendall(struct.pack("!H", len(query)) + query)
        size = struct.unpack("!H", _recv_exact(sock, 2))[0]
        packet = _recv_exact(sock, size)
    header = parse_dns_header(packet, qid)
    return {"reachable": header["is_response"], "resolved": header["is_response"] and header["rcode"] == 0 and header["answers"] > 0, **header, "bytes": len(packet)}


def test_dns_server(server: str, domain: str = REGISTRY_DOMAIN, timeout: float = 2.0) -> dict[str, Any]:
    try:
        udp = _query_udp(server, domain, timeout)
    except (OSError, ValueError, struct.error) as exc:
        udp = {"reachable": False, "resolved": False, "error": str(exc)}
    try:
        tcp = _query_tcp(server, domain, timeout)
    except (OSError, ValueError, struct.error) as exc:
        tcp = {"reachable": False, "resolved": False, "error": str(exc)}
    return {"server": server, "domain": domain, "udp": udp, "tcp": tcp}


def _check(title: str, status: str, detail: str, category: str = "Network") -> dict[str, str]:
    return {"title": title, "status": status, "detail": detail, "category": category}


def _read_wininet_proxy() -> dict[str, Any]:
    result = {"enabled": False, "server": "", "pac_url": ""}
    paths = [
        (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Internet Settings"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Internet Settings"),
    ]
    for hive, path in paths:
        try:
            with winreg.OpenKey(hive, path) as key:
                try:
                    result["enabled"] = result["enabled"] or bool(winreg.QueryValueEx(key, "ProxyEnable")[0])
                except OSError:
                    pass
                try:
                    result["server"] = str(winreg.QueryValueEx(key, "ProxyServer")[0])
                except OSError:
                    pass
                try:
                    result["pac_url"] = str(winreg.QueryValueEx(key, "AutoConfigURL")[0])
                except OSError:
                    pass
        except OSError:
            continue
    return result


def _winhttp_proxy_is_active(returncode: int, text: str) -> bool:
    """Only treat a successful netsh query as evidence of an active WinHTTP proxy."""
    return returncode == 0 and bool(text.strip()) and "Direct access" not in text


def _proxy_checks() -> tuple[dict[str, Any], list[dict[str, str]]]:
    wininet = _read_wininet_proxy()
    env_proxy = {key: os.environ.get(key, "") for key in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy") if os.environ.get(key)}
    winhttp_text = ""
    winhttp_returncode = -1
    try:
        winhttp = run_command(["netsh.exe", "winhttp", "show", "proxy"], timeout=6)
        winhttp_text = (winhttp.stdout or winhttp.stderr).strip()
        winhttp_returncode = winhttp.returncode
    except (OSError, subprocess.TimeoutExpired) as exc:
        winhttp_text = f"Could not inspect WinHTTP proxy: {exc}"
    winhttp_active = _winhttp_proxy_is_active(winhttp_returncode, winhttp_text)
    active = bool(wininet["enabled"] or wininet["pac_url"] or env_proxy or winhttp_active)
    details = []
    if wininet["enabled"]:
        details.append(f"WinINet proxy enabled: {wininet['server'] or '(server not listed)'}")
    if wininet["pac_url"]:
        details.append(f"PAC URL configured: {wininet['pac_url']}")
    if env_proxy:
        details.append("Proxy environment variables are set: " + ", ".join(env_proxy))
    if winhttp_returncode == 0 and winhttp_text:
        details.append("WinHTTP: " + winhttp_text)
    elif winhttp_text:
        details.append("WinHTTP settings could not be verified: " + winhttp_text)
    status = "warning" if active else ("info" if winhttp_returncode != 0 else "pass")
    return {"wininet": wininet, "environment": env_proxy, "winhttp": winhttp_text, "active": active}, [
        _check("Proxy configuration", status, "; ".join(details) if details else "No active user, WinHTTP, or environment proxy was detected.", "Windows")
    ]


def _firewall_status() -> tuple[dict[str, Any], list[dict[str, str]]]:
    script = r"""
try {
  $p = Get-NetFirewallProfile -ErrorAction Stop | Select-Object Name,Enabled,DefaultInboundAction,DefaultOutboundAction
  $blocks = @(Get-NetFirewallRule -PolicyStore ActiveStore -Enabled True -Direction Outbound -Action Block -ErrorAction Stop | Select-Object -First 50 DisplayName,Profile,PolicyStoreSourceType)
  [pscustomobject]@{ Profiles=@($p); OutboundBlockRules=$blocks } | ConvertTo-Json -Depth 5 -Compress
} catch { Write-Error $_; exit 3 }
"""
    try:
        result = run_powershell(script, timeout=12)
        if result.returncode == 0 and result.stdout.strip():
            data = json.loads(result.stdout.strip().splitlines()[-1])
            profiles = data.get("Profiles", [])
            if isinstance(profiles, dict):
                profiles = [profiles]
            enabled = [p.get("Name", "profile") for p in profiles if p.get("Enabled")]
            blocks = data.get("OutboundBlockRules") or []
            if isinstance(blocks, dict):
                blocks = [blocks]
            status = "warning" if blocks else "info"
            detail = f"Enabled profiles: {', '.join(enabled) or 'none reported'}."
            detail += f" {len(blocks)} enabled outbound block rule(s) returned (sample capped at 50)." if blocks else " No enabled outbound block rules were returned."
            return data, [_check("Windows Firewall", status, detail, "Windows")]
        err = (result.stderr or "Windows Firewall cmdlets did not return data.").strip()
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError) as exc:
        err = str(exc)
    return {"error": err}, [_check("Windows Firewall", "info", f"Firewall state/rule inspection unavailable: {err}", "Windows")]


def _vpn_status(adapters: list[AdapterInfo]) -> tuple[dict[str, Any], list[dict[str, str]]]:
    candidates = [a.alias for a in adapters if re.search(r"vpn|wireguard|openvpn|tailscale|zerotier|warp|globalprotect|anyconnect|forti|zscaler", (a.alias + " " + a.description), re.I)]
    script = r"""
try { $v=Get-VpnConnection -ErrorAction Stop | Select-Object Name,ConnectionStatus,ServerAddress; @($v) | ConvertTo-Json -Depth 4 -Compress }
catch { Write-Output ('UNAVAILABLE:' + $_.Exception.Message) }
"""
    try:
        completed = run_powershell(script, timeout=8)
        raw = completed.stdout.strip()
        profiles: Any = []
        unavailable = raw.startswith("UNAVAILABLE:") or completed.returncode != 0
        if raw and not unavailable:
            profiles = json.loads(raw.splitlines()[-1])
            if isinstance(profiles, dict):
                profiles = [profiles]
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError) as exc:
        profiles, unavailable = [], True
        reason = str(exc)
    else:
        reason = raw.replace("UNAVAILABLE:", "", 1) if unavailable else ""
    connected = [p for p in profiles if str(p.get("ConnectionStatus", "")).lower() == "connected"] if isinstance(profiles, list) else []
    if connected or candidates:
        status = "warning"
        detail = "Connected VPN profile(s): " + ", ".join(p.get("Name", "unnamed") for p in connected) if connected else "Possible VPN/virtual adapter(s): " + ", ".join(candidates)
    elif unavailable:
        status, detail = "info", f"VPN profile status unavailable: {reason or 'Windows VPN cmdlet did not return data.'}"
    else:
        status, detail = "pass", "No connected Windows VPN profile or obvious VPN adapter was detected."
    return {"profiles": profiles, "possible_adapters": candidates, "available": not unavailable}, [_check("VPN status", status, detail, "Windows")]


def _dns_client_check() -> tuple[dict[str, Any], list[dict[str, str]]]:
    try:
        completed = run_command(["sc.exe", "query", "Dnscache"], timeout=6)
        text = (completed.stdout + "\n" + completed.stderr).strip()
        running = "RUNNING" in text.upper()
        return {"raw": text, "running": running}, [_check("DNS Client service", "pass" if running else "warning", "DNS Client service is running." if running else text or "DNS Client service is not running or could not be queried.", "Windows")]
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"error": str(exc)}, [_check("DNS Client service", "info", f"Could not query DNS Client service: {exc}", "Windows")]


def _hosts_check() -> tuple[dict[str, Any], list[dict[str, str]]]:
    path = Path(os.environ.get("WINDIR", r"C:\Windows")) / "System32" / "drivers" / "etc" / "hosts"
    matches: list[str] = []
    try:
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.split("#", 1)[0].strip()
            parts = line.split()
            if len(parts) >= 2 and any(host.lower().rstrip(".") == REGISTRY_DOMAIN for host in parts[1:]):
                matches.append(line)
    except OSError as exc:
        return {"path": str(path), "error": str(exc)}, [_check("Hosts file", "info", f"Could not read hosts file: {exc}", "Windows")]
    status = "warning" if matches else "pass"
    detail = "Found registry.npmjs.org override(s): " + " | ".join(matches) if matches else "No registry.npmjs.org override was found."
    return {"path": str(path), "matches": matches}, [_check("Hosts file", status, detail, "Windows")]


def _system_resolution(timeout: float = 6) -> dict[str, Any]:
    script = r"""
try { [System.Net.Dns]::GetHostAddresses('registry.npmjs.org') | ForEach-Object { $_.IPAddressToString } }
catch { Write-Error $_.Exception.Message; exit 2 }
"""
    try:
        completed = run_powershell(script, timeout=timeout)
        addresses = [line.strip() for line in completed.stdout.splitlines() if line.strip()]
        if completed.returncode == 0 and addresses:
            return {"resolved": True, "addresses": addresses}
        return {"resolved": False, "error": (completed.stderr or completed.stdout or "No addresses returned.").strip()}
    except subprocess.TimeoutExpired:
        return {"resolved": False, "error": f"System DNS lookup exceeded {timeout:g} seconds."}
    except OSError as exc:
        return {"resolved": False, "error": str(exc)}


def _internet_test(host: str, port: int = 443, timeout: float = 3) -> dict[str, Any]:
    start = time.monotonic()
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return {"reachable": True, "milliseconds": round((time.monotonic() - start) * 1000)}
    except OSError as exc:
        return {"reachable": False, "error": str(exc), "milliseconds": round((time.monotonic() - start) * 1000)}


def _captive_portal_test(timeout: float = 4) -> dict[str, Any]:
    url = "http://www.msftconnecttest.com/connecttest.txt"
    request = urllib.request.Request(url, headers={"User-Agent": "DNSFixerPro/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            body = response.read(4096).decode("utf-8", errors="replace").strip()
            good = response.status == 200 and body == "Microsoft Connect Test"
            return {"reachable": True, "status_code": response.status, "body": body[:300], "captive_suspected": not good, "url": response.geturl()}
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return {"reachable": False, "error": str(exc), "captive_suspected": None, "url": url}


def collect_diagnostics(selected_alias: str | None = None, progress: Callable[[str], None] | None = None) -> dict[str, Any]:
    """Run safe read-only tests. This function never changes network settings."""
    report: dict[str, Any] = {"created_at": dt.datetime.now().astimezone().isoformat(timespec="seconds"), "checks": [], "dns_tests": [], "adapter": None}
    checks: list[dict[str, str]] = report["checks"]
    advance = progress or (lambda _message: None)

    advance("Reading adapter configuration…")
    adapters = detect_adapters()
    report["adapters"] = [asdict(a) for a in adapters]
    selected = next((a for a in adapters if selected_alias and a.alias == selected_alias), None)
    if selected is None:
        selected = next((a for a in adapters if a.active), adapters[0] if adapters else None)
    report["adapter"] = asdict(selected) if selected else None
    if selected:
        checks.append(_check("Active adapter", "pass" if selected.active else "warning", f"{selected.alias} · {selected.description or 'description unavailable'} · {selected.status}", "Adapter"))
        if selected.dhcp_enabled is True:
            dhcp_detail = "DHCP is enabled."
        elif selected.dhcp_enabled is False:
            dhcp_detail = "DHCP is disabled; the interface may use static addressing."
        else:
            dhcp_detail = "DHCP state could not be confirmed."
        checks.append(_check("DHCP", "pass" if selected.dhcp_enabled else ("warning" if selected.dhcp_enabled is False else "info"), dhcp_detail, "Adapter"))
        if selected.dns_servers:
            checks.append(_check("Configured DNS addresses", "pass", ", ".join(selected.dns_servers), "Adapter"))
        elif selected.dhcp_dns_servers:
            checks.append(_check("Configured DNS addresses", "warning", "No effective DNS server was returned by the active resolver API. DHCP lease metadata lists: " + ", ".join(selected.dhcp_dns_servers), "Adapter"))
        else:
            checks.append(_check("Configured DNS addresses", "warning", "No DNS server address was returned for this adapter.", "Adapter"))
    else:
        checks.append(_check("Active adapter", "fail", "No active network adapter details were returned.", "Adapter"))

    advance("Checking DNS Client, proxy, VPN, firewall, and hosts file…")
    for fn in (_dns_client_check,):
        _data, rows = fn(); checks.extend(rows)
        if fn is _dns_client_check:
            report["dns_client"] = _data
    report["proxy"], rows = _proxy_checks(); checks.extend(rows)
    report["vpn"], rows = _vpn_status(adapters); checks.extend(rows)
    report["firewall"], rows = _firewall_status(); checks.extend(rows)
    report["hosts"], rows = _hosts_check(); checks.extend(rows)

    advance("Testing internet reachability…")
    report["internet"] = {host: _internet_test(host, 443) for host in ("1.1.1.1", "8.8.8.8")}
    reachable_hosts = [host for host, result in report["internet"].items() if result["reachable"]]
    checks.append(_check("Internet over TCP 443", "pass" if reachable_hosts else "fail", "Connected to " + ", ".join(reachable_hosts) if reachable_hosts else "TCP 443 probes to 1.1.1.1 and 8.8.8.8 failed.", "Connectivity"))

    advance("Testing DNS over UDP and TCP…")
    targets: list[tuple[str, str]] = []
    if selected:
        for server in selected.dns_servers or selected.dhcp_dns_servers:
            targets.append((server, "Configured/DHCP DNS"))
    for server in PUBLIC_DNS:
        targets.append((server, "Public DNS connectivity test"))
    # Keep the scan bounded and deterministic if a profile exposes many DNS servers.
    targets = targets[:6]
    for server, source in targets:
        result = test_dns_server(server)
        result["source"] = source
        report["dns_tests"].append(result)
        udp_ok = result["udp"].get("resolved", False)
        tcp_ok = result["tcp"].get("resolved", False)
        if udp_ok or tcp_ok:
            status = "pass"
            detail = f"{server} resolved {REGISTRY_DOMAIN} over " + " and ".join(proto for proto, ok in (("UDP", udp_ok), ("TCP", tcp_ok)) if ok) + "."
        elif result["udp"].get("reachable") or result["tcp"].get("reachable"):
            status = "warning"
            detail = f"{server} responded, but did not return a successful A-record answer for {REGISTRY_DOMAIN}. UDP: {result['udp']}; TCP: {result['tcp']}"
        else:
            status = "fail"
            detail = f"{server} did not respond on DNS UDP/TCP 53. UDP: {result['udp'].get('error')}; TCP: {result['tcp'].get('error')}"
        checks.append(_check(f"DNS server {server} ({source})", status, detail, "DNS"))
    if not targets:
        checks.append(_check("DNS port 53", "fail", "No configured or DHCP DNS server was available to test.", "DNS"))

    advance("Resolving registry.npmjs.org through Windows DNS…")
    report["system_dns"] = _system_resolution()
    if report["system_dns"]["resolved"]:
        checks.append(_check("Windows DNS lookup", "pass", ", ".join(report["system_dns"]["addresses"]), "DNS"))
    else:
        checks.append(_check("Windows DNS lookup", "fail", report["system_dns"].get("error", "Resolution failed."), "DNS"))

    advance("Checking for captive portal…")
    report["captive_portal"] = _captive_portal_test()
    cp = report["captive_portal"]
    if cp.get("captive_suspected"):
        checks.append(_check("Captive portal", "warning", f"The Microsoft connectivity test returned unexpected content or a redirect: {cp.get('url')}", "Connectivity"))
    elif cp.get("reachable"):
        checks.append(_check("Captive portal", "pass", "Microsoft connectivity test returned its expected response.", "Connectivity"))
    else:
        checks.append(_check("Captive portal", "info", "Could not distinguish a captive portal from blocked HTTP or offline connectivity: " + cp.get("error", "unknown error"), "Connectivity"))

    report["summary"] = summarize_report(report)
    logging.info("Read-only diagnosis completed for adapter=%s summary=%s", selected.alias if selected else "none", report["summary"])
    advance("Diagnosis complete.")
    return report


def summarize_report(report: dict[str, Any]) -> str:
    system_dns = report.get("system_dns", {})
    internet = report.get("internet", {})
    dns_tests = report.get("dns_tests", [])
    working_dns = [t.get("server") for t in dns_tests if t.get("udp", {}).get("resolved") or t.get("tcp", {}).get("resolved")]
    reachable_ip = [host for host, result in internet.items() if result.get("reachable")]
    if system_dns.get("resolved"):
        return "Windows resolved registry.npmjs.org. If npm still fails, inspect registry/proxy configuration."
    if not reachable_ip:
        probe_errors = "; ".join(f"{host}: {result.get('error', 'unreachable')}" for host, result in internet.items())
        return "Windows DNS resolution failed and outbound TCP 443 probes did not connect" + (f" ({probe_errors})." if probe_errors else ".") + " Probe failure may reflect host network policy or this process's permissions."
    if working_dns:
        return "At least one DNS server answers direct queries, but Windows name resolution failed. Check adapter DNS assignment, DNS Client policy, and the hosts/proxy configuration."
    return "IP connectivity exists but no tested resolver answered. The configured resolver or network DNS policy is the likely blocker; contact the network administrator before changing DNS."


def format_report(report: dict[str, Any]) -> str:
    adapter = report.get("adapter") or {}
    lines = [
        "DNS Fixer Pro — Diagnostic Report",
        f"Generated: {report.get('created_at', 'unknown')}",
        f"Summary: {report.get('summary', 'No summary available')}",
        "",
        "Adapter",
        f"  Name: {adapter.get('alias', 'unknown')}",
        f"  Description: {adapter.get('description', 'unknown')}",
        f"  Status: {adapter.get('status', 'unknown')}",
        f"  DHCP enabled: {adapter.get('dhcp_enabled', 'unknown')}",
        f"  IPv4: {', '.join(adapter.get('ipv4', [])) or 'none returned'}",
        f"  IPv6: {', '.join(adapter.get('ipv6', [])) or 'none returned'}",
        f"  Subnet: {', '.join(adapter.get('subnet_masks', [])) or 'not returned'}",
        f"  Gateway: {', '.join(adapter.get('gateways', [])) or 'not returned'}",
        f"  Effective DNS: {', '.join(adapter.get('dns_servers', [])) or 'not returned'}",
        f"  DHCP DNS metadata: {', '.join(adapter.get('dhcp_dns_servers', [])) or 'not returned'}",
        f"  Manual DNS metadata: {', '.join(adapter.get('manual_dns_servers', [])) or 'not configured'}",
        "",
        "Checks",
    ]
    for row in report.get("checks", []):
        lines.append(f"  [{row.get('status', 'info').upper()}] {row.get('title')}: {row.get('detail')}")
    lines += ["", "DNS server probes"]
    for item in report.get("dns_tests", []):
        lines.append(f"  {item.get('server')} ({item.get('source', '')})")
        lines.append(f"    UDP: {item.get('udp')}")
        lines.append(f"    TCP: {item.get('tcp')}")
    lines += ["", "TCP 443 by IP"]
    for host, result in report.get("internet", {}).items():
        outcome = f"connected in {result.get('milliseconds', '?')} ms" if result.get("reachable") else f"failed: {result.get('error', 'unavailable')}"
        lines.append(f"  {host}: {outcome}")
    lines += ["", "Windows hostname resolution", json.dumps(report.get("system_dns", {}), indent=2, ensure_ascii=False)]
    lines += ["", "Captive portal probe", json.dumps(report.get("captive_portal", {}), indent=2, ensure_ascii=False)]
    lines += ["", "DNS Client service", json.dumps(report.get("dns_client", {}), indent=2, ensure_ascii=False)]
    lines += ["", "Proxy", json.dumps(report.get("proxy", {}), indent=2, ensure_ascii=False)]
    lines += ["", "VPN", json.dumps(report.get("vpn", {}), indent=2, ensure_ascii=False)]
    lines += ["", "Firewall", json.dumps(report.get("firewall", {}), indent=2, ensure_ascii=False)]
    lines += ["", "Hosts file", json.dumps(report.get("hosts", {}), indent=2, ensure_ascii=False)]
    lines += ["", "Note: report includes network configuration, not passwords or Wi-Fi credentials."]
    return "\n".join(lines)


def _ps_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _elevated_shell(script: str, timeout: int = 45) -> subprocess.CompletedProcess[str]:
    return run_powershell(script, timeout=timeout)


def _best_effort_backup(adapter_alias: str, task: str) -> tuple[list[str], list[str]]:
    warnings: list[str] = []
    saved: list[str] = []
    backup_dir = app_data_dir() / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    dump_path = backup_dir / f"netsh-interface-{stamp}.txt"
    try:
        completed = run_command(["netsh.exe", "interface", "dump"], timeout=20)
        if completed.returncode == 0 and completed.stdout.strip():
            dump_path.write_text(completed.stdout, encoding="utf-8")
            saved.append(str(dump_path))
        else:
            warnings.append("netsh interface dump did not return a configuration backup.")
    except (OSError, subprocess.TimeoutExpired) as exc:
        warnings.append(f"Could not save netsh interface backup: {exc}")
    if task in {"automatic_dhcp_dns", "custom_dns", "reset_winsock", "reset_tcpip"}:
        description = _ps_quote(f"DNS Fixer Pro before {task}")
        script = f"try {{ Checkpoint-Computer -Description {description} -RestorePointType MODIFY_SETTINGS -ErrorAction Stop; 'Restore point created.' }} catch {{ 'Restore point unavailable: ' + $_.Exception.Message }}"
        try:
            completed = _elevated_shell(script, timeout=40)
            text = (completed.stdout or completed.stderr).strip()
            if "created" in text.lower():
                saved.append(text)
            else:
                warnings.append(text or "System Restore did not confirm a restore point.")
        except (OSError, subprocess.TimeoutExpired) as exc:
            warnings.append(f"System Restore checkpoint was unavailable: {exc}")
    logging.info("Pre-repair backup task=%s saved=%s warnings=%s", task, saved, warnings)
    return saved, warnings


def run_repair_task(task: str, alias: str, dns_servers: Iterable[str] = ()) -> dict[str, Any]:
    """Execute one allowlisted repair. Caller must have confirmed it and elevated."""
    if task not in ALLOWED_REPAIRS:
        raise ValueError("Unsupported repair task")
    if not alias or alias.strip() != alias:
        raise ValueError("A valid network interface name is required")
    dns_list = [str(ipaddress.IPv4Address(address.strip())) for address in dns_servers]
    if task == "custom_dns" and not 1 <= len(dns_list) <= 2:
        raise ValueError("Provide one or two valid IPv4 DNS server addresses")
    if task != "custom_dns" and dns_list:
        raise ValueError("DNS addresses are only valid for the custom DNS repair")

    if os.name == "nt" and not is_admin():
        raise PermissionError("This repair requires administrator elevation.")

    logging.warning("Explicit repair started task=%s adapter=%s", task, alias)
    saved: list[str] = []
    warnings: list[str] = []
    if task not in {"flush_dns", "renew_dhcp"}:
        saved, warnings = _best_effort_backup(alias, task)
    results: list[dict[str, Any]] = []

    def execute(label: str, args: list[str], timeout: int = 90) -> None:
        try:
            done = run_command(args, timeout=timeout)
            results.append({"step": label, "returncode": done.returncode, "stdout": done.stdout.strip(), "stderr": done.stderr.strip(), "ok": done.returncode == 0})
        except (OSError, subprocess.TimeoutExpired) as exc:
            results.append({"step": label, "returncode": -1, "stdout": "", "stderr": str(exc), "ok": False})

    alias_arg = f"InterfaceAlias = {_ps_quote(alias)}"
    if task == "flush_dns":
        execute("Flush DNS resolver cache", ["ipconfig.exe", "/flushdns"])
    elif task == "renew_dhcp":
        execute("Renew DHCP lease", ["ipconfig.exe", "/renew", alias], timeout=60)
    elif task == "automatic_dhcp_dns":
        script = f"$ErrorActionPreference='Stop'; Set-NetIPInterface -InterfaceAlias {_ps_quote(alias)} -AddressFamily IPv4 -Dhcp Enabled -ErrorAction Stop; Set-DnsClientServerAddress -InterfaceAlias {_ps_quote(alias)} -ResetServerAddresses -ErrorAction Stop; 'IPv4 DHCP and automatic DNS enabled for ' + {_ps_quote(alias)}"
        completed = _elevated_shell(script, timeout=45)
        results.append({"step": "Restore automatic IPv4/DNS configuration", "returncode": completed.returncode, "stdout": completed.stdout.strip(), "stderr": completed.stderr.strip(), "ok": completed.returncode == 0})
        if completed.returncode == 0:
            execute("Renew DHCP lease", ["ipconfig.exe", "/renew", alias], timeout=60)
    elif task == "custom_dns":
        array = "@(" + ",".join(_ps_quote(x) for x in dns_list) + ")"
        script = f"$ErrorActionPreference='Stop'; Set-DnsClientServerAddress -InterfaceAlias {_ps_quote(alias)} -ServerAddresses {array} -ErrorAction Stop; 'Configured DNS for ' + {_ps_quote(alias)} + ': ' + ({array} -join ', ')"
        completed = _elevated_shell(script, timeout=45)
        results.append({"step": "Set explicitly approved IPv4 DNS servers", "returncode": completed.returncode, "stdout": completed.stdout.strip(), "stderr": completed.stderr.strip(), "ok": completed.returncode == 0})
    elif task == "reset_winsock":
        execute("Reset Winsock catalog", ["netsh.exe", "winsock", "reset"], timeout=60)
    elif task == "reset_tcpip":
        reset_log = app_data_dir() / "logs" / f"tcpip-reset-{dt.datetime.now():%Y%m%d-%H%M%S}.log"
        execute("Reset TCP/IP stack", ["netsh.exe", "int", "ip", "reset", str(reset_log)], timeout=90)

    ok = bool(results) and all(x.get("ok") for x in results)
    restart = task in {"reset_winsock", "reset_tcpip"} and ok
    outcome = {
        "task": task,
        "adapter": alias,
        "ok": ok,
        "restart_recommended": restart,
        "saved": saved,
        "warnings": warnings,
        "steps": results,
        "completed_at": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
    }
    logging.warning("Explicit repair finished task=%s ok=%s outcome=%s", task, ok, json.dumps(outcome, ensure_ascii=False))
    return outcome


def run_elevated_helper(task: str, payload_b64: str, result_file: str) -> int:
    """PyInstaller/self-invocation entry used only after a GUI confirmation and UAC consent."""
    configure_logging()
    result_path = Path(result_file)
    try:
        if task not in ALLOWED_REPAIRS:
            raise ValueError("Unsupported repair task")
        payload = json.loads(base64.urlsafe_b64decode(payload_b64.encode("ascii")).decode("utf-8"))
        outcome = run_repair_task(task, str(payload["alias"]), payload.get("dns_servers", []))
        exit_code = 0 if outcome.get("ok") else 1
    except Exception as exc:
        logging.exception("Elevated repair helper failed")
        outcome = {"task": task, "ok": False, "error": str(exc), "steps": []}
        exit_code = 1
    result_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = result_path.with_suffix(result_path.suffix + ".tmp")
    temporary.write_text(json.dumps(outcome, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(result_path)
    return exit_code


def format_repair_outcome(outcome: dict[str, Any]) -> str:
    lines = [f"Repair {outcome.get('task')}: {'succeeded' if outcome.get('ok') else 'failed'}", f"Adapter: {outcome.get('adapter', 'unknown')}"]
    for step in outcome.get("steps", []):
        lines.append(f"[{ 'OK' if step.get('ok') else 'FAILED' }] {step.get('step')}")
        if step.get("stdout"):
            lines.append(step["stdout"])
        if step.get("stderr"):
            lines.append(step["stderr"])
    for warning in outcome.get("warnings", []):
        lines.append("Backup/restore-point note: " + warning)
    if outcome.get("restart_recommended"):
        lines.append("Windows recommends a restart before relying on this reset.")
    if outcome.get("error"):
        lines.append("Error: " + outcome["error"])
    return "\n".join(lines)

