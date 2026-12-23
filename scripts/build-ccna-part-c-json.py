"""Build the reviewed, simulator-checkable draft for CCNA LAP 19 Part C.

The source PDF contains screenshots with incomplete machine-readable topology.
Every source item is represented; source-review notes remain explicit where the
original preconfiguration or operational behavior is not reproduced.
"""

import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "import-examples" / "ccna-part-c-19.json"
source_item_1 = json.loads((ROOT / "scripts" / "fixtures" / "ccna-part-c-item-1.json").read_text())["labs"][0]


def task(device, text, commands, rules=None):
    return {
        "device": device,
        "text": text,
        "points": 10,
        "hint": "enable\nconfigure terminal\n" + "\n".join(commands) + "\nend\nwrite memory",
        "rules": [*(rules or []), {"type": "saved"}],
    }


def lab(number, title, devices, links, tasks, notes, pages, initial=None, instructions=None):
    types = set()
    rows = []
    for name, kind, ports in devices:
        types.add(kind)
        interfaces = {port: {"status": "up"} for port in ports}
        row = {"name": name, "type": kind, "interfaces": interfaces}
        if name in (initial or {}):
            row["initialConfig"] = "enable\nconfigure terminal\n" + "\n".join(initial[name]) + "\nend"
        rows.append(row)
    link_rows = [{"fromDevice": a, "fromInterface": ai, "toDevice": b, "toInterface": bi} for a, ai, b, bi in links]
    required = ["engine:netsim-v1", "interaction:console", "interaction:physical-links"] + [f"device:{kind}" for kind in sorted(types)]
    commands = "\n".join(str(task.get("hint", "")) for task in tasks) + "\n" + "\n".join(str(row.get("initialConfig", "")) for row in rows)
    switches = {name for name, kind, _ in devices if kind == "switch"}
    if any(t["device"] in switches and re.search(r"(?m)^\s*(?:ip access-list |ip access-group )", t["hint"]) for t in tasks):
        required.append("feature:switch-ipv4-acl")
    if any(t["device"] in switches and re.search(r"(?m)^\s*router ospf \d+", t["hint"]) for t in tasks):
        required.append("feature:switch-ospf-configuration")
    if re.search(r"(?m)^\s*(?:permit|deny)\s+\S+\s+[^\n]*\s+log\s*$", commands):
        required.append("feature:acl-log-configuration")
    for pattern, capability in [
        (r"(?m)^\s*(?:line vty |username \S+ privilege \d+ algorithm-type (?:scrypt|sha256) secret )", "feature:local-vty"),
        (r"(?m)^\s*ip dhcp snooping verify mac-address", "feature:dhcp-snooping-mac-verification"),
        (r"(?m)^\s*ntp (?:server|master|source)", "feature:ntp-configuration"),
        (r"(?m)^\s*(?:ip ssh |crypto key generate rsa |ip domain-name )", "feature:ssh-configuration"),
        (r"(?m)^\s*ip helper-address", "feature:dhcp-relay-basic"),
        (r"(?m)^\s*ip address dhcp", "feature:dhcp-client-basic"),
        (r"(?m)^\s*no ip dhcp snooping information option", "feature:dhcp-snooping-option82"),
    ]:
        if re.search(pattern, commands, re.I):
            required.append(capability)
    for entry in tasks:
        for rule in entry["rules"]:
            required.append("rule:" + rule["type"])
    return {
        "sourceId": f"part-c-{number}", "sourcePages": pages, "engine": "netsim-v1",
        "title": f"CCNA Part C item {number}: {title}",
        "instructions": instructions or "Configure the devices to meet each task. Save your configuration before finishing.",
        "topology": "; ".join(f"{a} {ai} connects to {b} {bi}" for a, ai, b, bi in links) + ".",
        "devices": rows, "links": link_rows, "tasks": tasks,
        "access": "FREE", "durationMinutes": 60,
        "importReview": {
            "sourceCoverage": "partial" if notes else "complete",
            "requiredCapabilities": sorted(set(required)),
            "assumptions": ["Only the shown physical links are modeled; check the complete source diagram before publishing."] if notes else [],
            "unresolvedRequirements": notes,
        },
    }


S = lambda name, *ports: (name, "switch", list(ports) or ["Ethernet0/0"])
R = lambda name, *ports: (name, "router", list(ports) or ["Ethernet0/0"])
H = lambda name: (name, "host", ["eth0"])
E0, E1, E2, E3 = (f"Ethernet0/{i}" for i in range(4))
V100, V212, V220 = "Vlan100", "Vlan212", "Vlan220"
labs = [source_item_1]

# Item 2: PAT, NTP, DHCP relay and SSH. R2's source-side NAT/DHCP baseline is
# mentioned by the exercise but absent from the screenshot, so review is needed.
labs.append(lab(2, "PAT, NTP, DHCP relay and SSH", [R("R2", E0, E1), S("SW1", E0, V100)],
    [("R2", E1, "SW1", E0)], [
        task("R2", "Complete PAT for the inside address 10.0.12.1 and configure SSH version 2 with a 2048-bit RSA key and SSH-only VTY access.",
             ["ip nat inside source list 11 interface Ethernet0/0 overload", "ip domain-name r2domain.com", "crypto key generate rsa modulus 2048", "ip ssh version 2", "line vty 0 4", "login local", "transport input ssh"]),
        task("SW1", "Use R2 as the NTP server and relay VLAN 100 DHCP requests to R2.",
             ["ntp server 10.0.12.2", "interface Vlan100", "ip helper-address 10.0.12.2"]),
    ], ["R2's predefined NAT ACL, inside/outside ports, DHCP pool and reachability are not fully visible; verify before publishing.", "SSH is checked as configuration; no interactive SSH server is modeled."], [1, 2]))

labs.append(lab(3, "PAT, NTP, DHCP relay, DHCP client and SSH timeout", [R("R2", E0, E1), S("SW1", E0, V212), R("R3", E0)],
    [("R2", E1, "SW1", E0)], [
        task("R2", "Complete PAT for 10.0.112.1 and configure the 2048-bit SSH key and 90-second VTY timeout.",
             ["ip nat inside source list 12 interface Ethernet0/0 overload", "crypto key generate rsa modulus 2048", "ip ssh time-out 90"]),
        task("SW1", "Use R2 for NTP and relay DHCP from VLAN 212 to R2.",
             ["ntp server 10.0.112.2", "interface Vlan212", "ip helper-address 10.0.112.2"]),
        task("R3", "Obtain the LAN interface address through DHCP.", ["interface Ethernet0/0", "ip address dhcp"]),
    ], ["Confirm the source NAT ACL, DHCP pool, cabling and all IP addresses.", "VTY session timeout is stored as configuration; no interactive SSH session is modeled."], [2]))

labs.append(lab(4, "PAT, NTP, DHCP client and SSH removal", [R("R2", E0, E1), S("SW1", E0, V220), R("R3", E0)],
    [("R2", E1, "SW1", E0)], [
        task("R2", "Complete PAT for 10.0.122.1 and remove SSH version 2 and VTY SSH transport.",
             ["ip nat inside source list 20 interface Ethernet0/0 overload", "no ip ssh version 2", "line vty 0 4", "no transport input"]),
        task("R3", "Use R2 for NTP and obtain the LAN address through DHCP.",
             ["ntp server 10.0.122.2", "interface Ethernet0/0", "ip address dhcp"]),
        task("SW1", "Relay VLAN 220 DHCP requests to R2.", ["interface Vlan220", "ip helper-address 10.0.122.2"]),
    ], ["Confirm the source NAT ACL, DHCP pool, cabling and all IP addresses."], [3], initial={"R2": ["ip ssh version 2", "line vty 0 4", "transport input ssh"]}))

labs.append(lab(5, "VLAN 30 SALES, access ports and CDP", [S("SW1", E0, E1, E2), S("SW2", E0, E1, E2, E3)],
    [("SW1", E0, "SW2", E0)], [
        task("SW1", "Allow R1 to discover SW1 with CDP while keeping other attached devices from discovering it.", ["cdp run", "interface Ethernet0/1", "no cdp enable", "exit", "interface Ethernet0/2", "no cdp enable"]),
        task("SW2", "Name VLAN 30 SALES and put the server and PC3 on their designated access VLANs.", ["vlan 20", "exit", "vlan 30", "name SALES", "exit", "interface Ethernet0/2", "switchport mode access", "switchport access vlan 20", "exit", "interface Ethernet0/3", "switchport mode access", "switchport access vlan 30"]),
    ], ["The R1, PC and server links and preconfigured addressing need confirmation against the diagram."], [4]))

labs.append(lab(6, "Primary and floating static routes", [R("R1", E0, E1, E2), R("R2", E0), R("R3", E0)],
    [("R1", E1, "R2", E0), ("R1", E2, "R3", E0)], [
        task("R1", "Prefer R2 for R4's LAN, use R3 as a backup, and set the shortest default route to the Internet.",
             ["ip route 10.0.44.0 255.255.255.0 10.0.12.2", "ip route 10.0.44.0 255.255.255.0 10.0.23.2 2", "ip route 0.0.0.0 0.0.0.0 10.0.23.3"]),
        task("R3", "Configure a default route towards the Internet.", ["ip route 0.0.0.0 0.0.0.0 209.165.201.3"]),
    ], ["Verify next hops and all R4/ISP addressing against the source diagram.", "Backup failover and end-to-end ping require the full source topology, which is not modeled here."], [4, 5]))

labs.append(lab(7, "OSPF area 0 and designated router election", [R("R1", E0, E1, E2), R("R2", E0, E1), R("R3", E0, E1), S("SW101", E0, E1)],
    [("R1", E0, "R2", E0), ("R1", E1, "R3", E0), ("R1", E2, "SW101", E0)], [
        task("R1", "Enable OSPF process 101 in area 0 using one network statement and set interface priority for DR selection.",
             ["interface range Ethernet0/0-2", "ip ospf priority 8", "exit", "router ospf 101", "network 0.0.0.0 255.255.255.255 area 0"]),
        task("R2", "Enable OSPF 101 and make the attached interfaces ineligible for DR.",
             ["interface range Ethernet0/0-1", "ip ospf priority 0", "exit", "router ospf 101", "network 0.0.0.0 255.255.255.255 area 0"]),
        task("R3", "Enable OSPF 101 and make the attached interfaces ineligible for DR.",
             ["interface range Ethernet0/0-1", "ip ospf priority 0", "exit", "router ospf 101", "network 0.0.0.0 255.255.255.255 area 0"]),
        task("SW101", "Enable OSPF process 101 in area 0 with one network statement.",
             ["router ospf 101", "network 0.0.0.0 255.255.255.255 area 0"]),
    ], ["Layer-3 switch OSPF and full DR election need the source IP topology and operational review."], [5]))

labs.append(lab(8, "IPv6 primary and floating static routes", [R("R1", E0, E1), R("R2", E0, E1), R("R3", E0, E1), R("R4", E0, E1)],
    [("R1", E0, "R2", E0), ("R1", E1, "R3", E0), ("R2", E1, "R4", E0)], [
        task("R1", "Prefer R2 for 2001:db8:41::/64 and use R3 if the primary path fails.",
             ["ipv6 route 2001:db8:41::/64 2001:db8:12::2", "ipv6 route 2001:db8:41::/64 2001:db8:13::3 2"]),
        task("R2", "Route the server network towards R4.", ["ipv6 route 2001:db8:41::/64 2001:db8:24::4"]),
        task("R3", "Route the server network towards R4.", ["ipv6 route 2001:db8:41::/64 2001:db8:34::4"]),
        task("R4", "Add IPv6 return paths towards R1.", ["ipv6 route 2001:db8:12::/64 2001:db8:24::2", "ipv6 route 2001:db8:13::/64 2001:db8:34::3"]),
    ], ["Confirm the exact IPv6 addresses and the R3–R4 link; IPv6 failover, ping and traceroute are not fully modeled."], [6]))

labs.append(lab(9, "Local VTY, extended ACL and port security", [S("SW101", E0, E1, "Vlan200"), S("SW102", E0, E1)],
    [("SW101", E1, "SW102", E1)], [
        task("SW101", "Allow local Telnet on VTY 0–4. With ENT_ACL, block PC2 pinging PC1, allow only PC2 Telnet, and permit other traffic.",
             ["username support privilege 15 password max2learn", "line vty 0 4", "login local", "transport input telnet", "exit", "ip access-list extended ENT_ACL", "deny icmp host 192.168.200.10 host 192.168.100.10", "permit tcp host 192.168.200.10 host 192.168.200.1 eq telnet", "deny tcp 192.168.200.0 0.0.0.255 any eq telnet", "permit ip any any", "exit", "interface Vlan200", "ip access-group ENT_ACL in"]),
        task("SW102", "Limit Ethernet0/0 to four secure MACs, protect on violations, and learn addresses dynamically.",
             ["interface Ethernet0/0", "switchport port-security", "switchport port-security maximum 4", "switchport port-security violation protect", "switchport port-security mac-address sticky"]),
    ], ["The diagram's PC and router links and SW101 SVI addresses require source confirmation.", "Telnet login is configuration-graded; the simulator does not provide an interactive Telnet server."], [6, 7]))

labs.append(lab(10, "Host, default and floating static routes", [R("R1", E0, E1, E2), R("R2", E0, E1), R("R3", E0), R("R5", E0)],
    [("R1", E0, "R5", E0), ("R1", E2, "R2", E0), ("R1", E1, "R3", E0)], [
        task("R5", "Add a host route for R6's 10.200.205.6 address.", ["ip route 10.200.205.6 255.255.255.255 10.100.105.1"]),
        task("R1", "Use R3 as the preferred route towards R6, then R2 as a floating route with distance 205.", ["ip route 10.200.205.6 255.255.255.255 10.133.133.3", "ip route 10.200.205.6 255.255.255.255 10.122.102.2 205"]),
        task("R2", "Route return traffic to the 10.100.105.0/25 network.", ["ip route 10.100.105.0 255.255.255.128 10.122.102.1"]),
    ], ["Confirm source next-hop IPs and the omitted R4/R6 links.", "Failover and end-to-end ping/traceroute need the complete topology."], [7, 8]))

labs.append(lab(11, "Local VTY, ACL changes and DHCP snooping", [R("R1", E0, E1), S("SW101", E0, E1), S("SW103", E0, E1)],
    [("R1", E1, "SW103", E0), ("SW103", E1, "SW101", E0)], [
        task("SW103", "Add the SHA256 local user devnet with Telnet on VTY 0–4.", ["username devnet privilege 15 algorithm-type sha256 secret access8cli", "line vty 0 4", "login local", "transport input telnet"]),
        task("R1", "Extend INTERNET_ACL to allow source 172.16.0.0/16 HTTPS and VLAN 101 Telnet, then deny and log other traffic.",
             ["ip access-list extended INTERNET_ACL", "permit tcp 172.16.0.0 0.0.255.255 any eq 443", "permit tcp 172.16.101.0 0.0.0.255 any eq telnet", "deny ip any any log"]),
        task("SW101", "Enable DHCP snooping for VLAN 101, disable Option 82 insertion, and check client MACs.",
             ["ip dhcp snooping vlan 101", "no ip dhcp snooping information option", "ip dhcp snooping verify mac-address"]),
    ], ["The source's existing INTERNET_ACL ACEs and full connectivity are not visible; preserve them during source review.", "The ACL log keyword is accepted as configuration; detailed ingress/MAC/port packet logging is not modeled."], [8, 9]))

labs.append(lab(12, "VLAN 99 FINANCIAL and access ports", [S("SW1", E0, E1, E2), S("SW2", E0, E1, E2), S("SW3", E0, E1, E2)],
    [("SW1", E0, "SW2", E0), ("SW2", E1, "SW3", E1)], [
        task("SW1", "Create VLAN 99 FINANCIAL, enable CDP globally and block CDP discovery from PC1's port.", ["cdp run", "vlan 99", "name FINANCIAL", "exit", "interface Ethernet0/2", "switchport mode access", "switchport access vlan 99", "no cdp enable"]),
        task("SW2", "Create VLAN 99 FINANCIAL and set PC2's port to access mode.", ["vlan 99", "name FINANCIAL", "exit", "interface Ethernet0/2", "switchport mode access"]),
        task("SW3", "Create VLAN 99 FINANCIAL and place PC3's access port in it.", ["vlan 99", "name FINANCIAL", "exit", "interface Ethernet0/2", "switchport mode access", "switchport access vlan 99"]),
    ], ["Check all PC attachment ports and trunk links against the source diagram before publishing."], [9, 10]))

labs.append(lab(13, "Primary and floating host routes", [R("R1", E0, E1, E2), R("R2", E0), R("R3", E0)],
    [("R1", E1, "R2", E0), ("R1", E2, "R3", E0)], [
        task("R1", "Prefer R2 for PC1 at 10.0.41.10, keep R3 as backup, and use a default route to the Internet.",
             ["ip route 10.0.41.10 255.255.255.255 10.0.12.2", "ip route 10.0.41.10 255.255.255.255 10.0.13.3 2", "ip route 0.0.0.0 0.0.0.0 10.0.13.3"]),
        task("R3", "Configure an Internet default route.", ["ip route 0.0.0.0 0.0.0.0 209.165.201.1"]),
    ], ["Confirm PC1, R4 and ISP preconfiguration and exact source next hops.", "Full failover/connectivity is not assessed without the complete source network."], [10]))

labs.append(lab(14, "Local VTY, CORP_ACL and DHCP snooping", [R("GW1", E0, E1), S("SW1", E0, E1, E2)],
    [("GW1", E0, "SW1", E0)], [
        task("GW1", "Allow local Telnet on VTY 0–4 and apply CORP_ACL to permit VLAN 10 BOOTP and HTTPS, then deny and log other traffic.",
             ["username wheel privilege 15 algorithm-type scrypt secret lock3path", "line vty 0 4", "login local", "transport input telnet", "exit", "ip access-list extended CORP_ACL", "permit udp 10.10.0.0 0.0.0.255 eq bootpc any eq bootps", "permit tcp 10.10.0.0 0.0.0.255 any eq 443", "deny ip any any log", "exit", "interface Ethernet0/0", "ip access-group CORP_ACL in"]),
        task("SW1", "Enable VLAN 10 DHCP snooping, disable Option 82, check MACs, and trust the two uplinks.",
             ["ip dhcp snooping", "ip dhcp snooping vlan 10", "no ip dhcp snooping information option", "ip dhcp snooping verify mac-address", "interface range Ethernet0/1-2", "ip dhcp snooping trust"]),
    ], ["Confirm GW1 ACL placement and all VLAN 10 links.", "Detailed ACL packet logging is not modeled."], [11]))

labs.append(lab(15, "NAT/PAT, NTP, DHCP relay and SSH", [R("R1", E0, E1, "Loopback0"), S("SW1", E0, E1)],
    [("R1", E1, "SW1", E0)], [
        task("R1", "Complete PAT using the predefined ACL 192 and make R1 the NTP source.",
             ["ip nat inside source list 192 interface Ethernet0/0 overload", "ntp master 1", "ntp source Loopback0"]),
        task("SW1", "Use R1 for NTP, configure SSH v2 with a 2048-bit RSA key, and relay DHCP from the LAN.",
             ["ntp server 209.165.202.134", "ip ssh version 2", "crypto key generate rsa modulus 2048", "interface Ethernet0/1", "ip helper-address 172.16.0.9"]),
    ], ["R1's predefined NAT ACL, DHCP pool and all port addressing must be confirmed against the source.", "NTP and SSH are configuration-graded; no time synchronization or interactive SSH service is modeled."], [12]))

labs.append(lab(16, "Voice/data VLANs and LLDP", [R("R1", E0), S("SW1", E0, E1, E2), S("SW2", E0, E1)],
    [("R1", E0, "SW1", E2), ("SW1", E0, "SW2", E0)], [
        task("SW1", "Name VLAN 10 Engineering, configure Ethernet0/1 for data VLAN 10 and voice VLAN 11, enable LLDP to SW2, and disable CDP towards R1.",
             ["vlan 10", "name Engineering", "exit", "lldp run", "interface Ethernet0/0", "lldp transmit", "lldp receive", "exit", "interface Ethernet0/1", "switchport mode access", "switchport access vlan 10", "switchport voice vlan 11", "exit", "interface Ethernet0/2", "no cdp enable"]),
        task("SW2", "Enable LLDP to SW1 and configure PC2 as an access port in VLAN 30.",
             ["lldp run", "interface Ethernet0/0", "lldp transmit", "lldp receive", "exit", "interface Ethernet0/1", "switchport mode access", "switchport access vlan 30"]),
    ], ["Verify the PC and IP phone connections and source VLAN assignments."], [12, 13]))

labs.append(lab(17, "LACP Port-channel 12 and native VLAN 35", [S("SW1", E0, E1, E2), S("SW2", E0, E1, E2), S("SW3", E0, E1)],
    [("SW1", E0, "SW2", E0), ("SW1", E1, "SW2", E1), ("SW1", E2, "SW3", E0), ("SW2", E2, "SW3", E1)], [
        task("SW1", "Trunk Ethernet0/0–2, use LACP active Port-channel 12 on 0/0–1, and native VLAN 35 on 0/2.",
             ["interface range Ethernet0/0-2", "switchport mode trunk", "exit", "interface range Ethernet0/0-1", "channel-group 12 mode active", "exit", "interface Ethernet0/2", "switchport trunk native vlan 35"]),
        task("SW2", "Trunk Ethernet0/0–2, use LACP passive Port-channel 12 on 0/0–1, and native VLAN 35 on 0/2.",
             ["interface range Ethernet0/0-2", "switchport mode trunk", "exit", "interface range Ethernet0/0-1", "channel-group 12 mode passive", "exit", "interface Ethernet0/2", "switchport trunk native vlan 35"]),
        task("SW3", "Trunk both ports and use native VLAN 35.",
             ["interface range Ethernet0/0-1", "switchport mode trunk", "switchport trunk native vlan 35"]),
    ], [], [13, 14]))

labs.append(lab(18, "Trunk restrictions and LACP Port-channel 34", [R("R1", E0), S("SW1", E0, E1, E2), S("SW2", E0, E1, E2), S("SW3", E0, E1, E2), S("SW4", E0, E1, E2)],
    [("R1", E0, "SW1", E0), ("SW1", E1, "SW2", E1), ("SW1", E2, "SW3", E2), ("SW2", E2, "SW4", E2), ("SW3", E0, "SW4", E0), ("SW3", E1, "SW4", E1)], [
        task("SW1", "Restrict Ethernet0/0 to VLANs 5 and 6 and make Ethernet0/1's native VLAN 77.",
             ["interface Ethernet0/0", "switchport trunk allowed vlan 5,6", "exit", "interface Ethernet0/1", "switchport trunk native vlan 77"]),
        task("SW2", "Make Ethernet0/1's native VLAN 77 and restrict Ethernet0/2 to VLAN 6.",
             ["interface Ethernet0/1", "switchport trunk native vlan 77", "exit", "interface Ethernet0/2", "switchport trunk allowed vlan 6"]),
        task("SW3", "Negotiate LACP actively on both ports in Port-channel 34.",
             ["interface range Ethernet0/0-1", "channel-group 34 mode active"]),
        task("SW4", "Use passive LACP on both ports in Port-channel 34.",
             ["interface range Ethernet0/0-1", "channel-group 34 mode passive"]),
    ], ["Confirm R1's exact source port and the preconfigured trunk state on every switch."], [14, 15],
    initial={name: [f"interface range Ethernet0/0-2", "switchport mode trunk"] for name in ("SW1", "SW2", "SW3", "SW4")}))

labs.append(lab(19, "IPv4 and IPv6 first/last usable addresses", [R("R1", E0), R("R2", E0)],
    [("R1", E0, "R2", E0)], [
        task("R1", "Set Ethernet0/0 to the first usable IPv4 and IPv6 addresses of the shown networks.",
             ["interface Ethernet0/0", "ip address 192.168.18.17 255.255.255.252", "ipv6 enable", "ipv6 address 2001:db8:12::11/126"]),
        task("R2", "Set Ethernet0/0 to the last usable IPv4 and IPv6 addresses of the shown networks.",
             ["interface Ethernet0/0", "ip address 192.168.18.18 255.255.255.252", "ipv6 enable", "ipv6 address 2001:db8:12::13/126"]),
    ], [], [15]))

assert len(labs) == 19
assert [row["sourceId"] for row in labs] == [f"part-c-{number}" for number in range(1, 20)]
document = {"version": 2, "sourceInventory": {"totalExercises": 19, "excluded": []}, "labs": labs}
OUT.write_text(json.dumps(document, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
print(OUT)
