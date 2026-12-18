import struct
import unittest

from dnsfixer_core import _winhttp_proxy_is_active, build_dns_query, parse_dns_header, parse_ipconfig_all, run_repair_task


class DnsPacketTests(unittest.TestCase):
    def test_query_has_valid_id_and_question(self):
        query_id, packet = build_dns_query("registry.npmjs.org", 0x1234)
        self.assertEqual(packet[:2], b"\x12\x34")
        self.assertEqual(query_id, 0x1234)
        self.assertEqual(struct.unpack("!H", packet[4:6])[0], 1)
        self.assertTrue(packet.endswith(b"\x00\x00\x01\x00\x01"))

    def test_parse_response_header(self):
        packet = struct.pack("!HHHHHH", 7, 0x8180, 1, 2, 0, 0)
        parsed = parse_dns_header(packet, 7)
        self.assertTrue(parsed["is_response"])
        self.assertEqual(parsed["answers"], 2)
        self.assertEqual(parsed["rcode"], 0)

    def test_reject_short_or_mismatched_response(self):
        with self.assertRaises(ValueError):
            parse_dns_header(b"short")
        with self.assertRaises(ValueError):
            parse_dns_header(struct.pack("!HHHHHH", 1, 0x8180, 1, 0, 0, 0), 2)


class WindowsConfigParserTests(unittest.TestCase):
    def test_parse_wifi_adapter_from_ipconfig_text(self):
        sample = """Windows IP Configuration

Wireless LAN adapter Wi-Fi:

   Description . . . . . . . . . . . : Intel(R) Wi-Fi 6 AX201
   Physical Address. . . . . . . . . : 00-11-22-33-44-55
   DHCP Enabled. . . . . . . . . . . : Yes
   IPv4 Address. . . . . . . . . . . : 192.168.1.42(Preferred)
   Subnet Mask . . . . . . . . . . . : 255.255.255.0
   Default Gateway . . . . . . . . . : 192.168.1.1
   DNS Servers . . . . . . . . . . . : 10.74.66.198
                                       1.1.1.1
"""
        adapters = parse_ipconfig_all(sample)
        wifi = next(adapter for adapter in adapters if adapter.alias == "Wi-Fi")
        self.assertEqual(wifi.description, "Intel(R) Wi-Fi 6 AX201")
        self.assertEqual(wifi.ipv4, ["192.168.1.42"])
        self.assertEqual(wifi.gateways, ["192.168.1.1"])
        self.assertTrue(wifi.dhcp_enabled)
        self.assertEqual(wifi.dns_servers, ["10.74.66.198", "1.1.1.1"])


class RepairGuardTests(unittest.TestCase):
    def test_invalid_task_is_rejected_before_any_command(self):
        with self.assertRaisesRegex(ValueError, "Unsupported repair"):
            run_repair_task("arbitrary-command", "Wi-Fi")

    def test_invalid_custom_dns_is_rejected(self):
        with self.assertRaises(ValueError):
            run_repair_task("custom_dns", "Wi-Fi", ["not-an-ip"])
        with self.assertRaises(ValueError):
            run_repair_task("custom_dns", "Wi-Fi", [])


class ProxyDetectionTests(unittest.TestCase):
    def test_failed_winhttp_command_is_not_misreported_as_active_proxy(self):
        self.assertFalse(_winhttp_proxy_is_active(1, "The following command was not found: winhttp show proxy."))

    def test_direct_access_is_not_an_active_proxy(self):
        self.assertFalse(_winhttp_proxy_is_active(0, "Current WinHTTP proxy settings: Direct access (no proxy server)."))

    def test_successful_proxy_output_is_reported_active(self):
        self.assertTrue(_winhttp_proxy_is_active(0, "Current WinHTTP proxy settings: Proxy Server(s) : proxy.example:8080"))


if __name__ == "__main__":
    unittest.main()
