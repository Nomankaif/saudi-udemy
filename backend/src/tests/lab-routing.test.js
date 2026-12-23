import test from "node:test";
import assert from "node:assert/strict";
import { validateLab } from "../services/lab.service.js";
import { simulate } from "../services/netsim.service.js";

const up = (ip, ipv6) => ({ status: "up", ip, ipv6 });
const link = (fromDevice, fromInterface, toDevice, toInterface) => ({ fromDevice, fromInterface, toDevice, toInterface });
const config = (...lines) => ["enable", "configure terminal", ...lines, "end"].join("\n");
const journal = (device, hint) => hint.split("\n").map(command => ({ device, command }));
const task = (device, hint, ...rules) => ({ device, text: "Verify network operation", points: 10, hint, rules });
const ping = (value, expect = "success") => ({ type: "ping", value, expect });
const lab = (devices, links, tasks) => validateLab({
  title: "Routing", engine: "netsim-v1", category: "Cisco", access: "FREE", durationMinutes: 30, devices, links, tasks,
});
const hosts = [10, 20].map(v => ({
  name: "PC" + v, type: "host", gateway: "10.0." + v + ".1",
  interfaces: { eth0: up("10.0." + v + ".2/24") },
}));
const cables = [link("S", "Ethernet0/1", "PC10", "eth0"), link("S", "Ethernet0/2", "PC20", "eth0")];
const access = ["vlan 10", "exit", "vlan 20", "exit", "interface e0/1", "switchport access vlan 10",
  "interface e0/2", "switchport access vlan 20", "exit"];
const sw = (...lines) => ({
  name: "S", type: "switch", interfaces: { "Ethernet0/1": up(), "Ethernet0/2": up(), "Ethernet0/3": up() },
  initialConfig: config(...access, ...lines),
});

test("a routed switch relays DHCP and pings through PAT with a working return path", async () => {
  const devices = [
    { name: "Client", type: "host", console: false, dhcp: true, interfaces: { eth0: up() } },
    { name: "S", type: "switch", interfaces: { E1: up("10.0.1.1/24"), E2: up("10.0.2.1/30") } },
    { name: "R", type: "router", interfaces: { E1: up("10.0.2.2/30"), E2: up("192.0.2.1/30") },
      initialConfig: config("ip dhcp excluded-address 10.0.1.1 10.0.1.9", "ip dhcp pool CLIENTS", "network 10.0.1.0 255.255.255.0",
        "default-router 10.0.1.1", "exit", "access-list 11 permit host 10.0.2.1", "interface E1", "ip nat outside", "exit") },
    { name: "ISP", type: "router", interfaces: { E1: up("192.0.2.2/30") } },
  ];
  const swHint = config("ip route 0.0.0.0 0.0.0.0 10.0.2.2", "interface E1", "ip helper-address 10.0.2.2");
  const routerHint = config("interface E1", "no ip nat outside", "ip nat inside", "interface E2", "ip nat outside",
    "exit", "ip nat inside source list 11 interface E2 overload");
  const definition = lab(devices, [link("Client", "eth0", "S", "E1"), link("S", "E2", "R", "E1"), link("R", "E2", "ISP", "E1")],
    [task("S", swHint, { type: "static_route", value: "0.0.0.0/0", nextHop: "10.0.2.2" }), task("R", routerHint),
      task("S", "", ping("192.0.2.2")), task("Client", "", { type: "dhcp_lease", value: "10.0.1.0/24" })]);
  assert.equal((await simulate(definition, {}, "validate")).valid, true);
  const state = { journal: journal("S", swHint) };
  assert.equal((await simulate(definition, state, "grade")).tasks[2].passed, false);
  state.journal.push(...journal("R", routerHint), ...journal("S", "ping 192.0.2.2"));
  const show = command => simulate(definition, state, "command", { device: "R", command });
  assert.match((await show("show ip nat translations")).output, /192\.0\.2\.1\s+10\.0\.2\.1/);
  assert.match((await show("show ip dhcp binding")).output, /10\.0\.1\.10/);
});

test("router subinterfaces forward only across the right live trunk VLAN", async () => {
  const router = { name: "R", type: "router", interfaces: { "Ethernet0/0": up() } };
  const hint = config("interface e0/0.10", "encapsulation dot1Q 10", "ip address 10.0.10.1 255.255.255.0",
    "interface e0/0.20", "encapsulation dot1Q 20", "ip address 10.0.20.1 255.255.255.0");
  const definition = lab([sw("interface e0/3", "switchport mode trunk"), router, ...hosts],
    [...cables, link("S", "Ethernet0/3", "R", "Ethernet0/0")],
    [task("R", hint), task("PC10", "", ping("10.0.20.2"))]);
  assert.equal((await simulate(definition, {}, "validate")).valid, true);
  for (const commands of [
    journal("R", hint.replace("dot1Q 20", "dot1Q 30")),
    [...journal("R", hint), ...journal("S", config("interface e0/3", "switchport trunk allowed vlan 10"))],
    [...journal("R", hint), ...journal("R", config("interface e0/0", "shutdown"))],
  ]) {
    assert.equal((await simulate(definition, { journal: commands }, "grade")).tasks[1].passed, false);
  }
});

test("an inbound SVI ACL can block echo requests while permitting replies", async () => {
  const gateway = sw("interface Vlan10", "ip address 10.0.10.1 255.255.255.0",
    "interface Vlan20", "ip address 10.0.20.1 255.255.255.0");
  const hint = config("ip access-list extended USERS", "deny icmp any any echo", "permit ip any any",
    "exit", "interface Vlan20", "ip access-group USERS in");
  const definition = lab([gateway, ...hosts], cables, [task("S", hint),
    task("PC10", "", ping("10.0.20.2")), task("PC20", "", ping("10.0.10.2", "fail"))]);
  assert.equal((await simulate(definition, {}, "grade")).tasks[2].passed, false);
  assert.equal((await simulate(definition, {}, "validate")).valid, true);
});

test("multilayer switch OSPF, election and routed ping require a shared VLAN", async () => {
  const gateway = sw("interface Vlan10", "ip address 10.0.10.1 255.255.255.0");
  gateway.interfaces.Vlan10 = up();
  const router = { name: "R", type: "router", interfaces: { "Ethernet0/0": up("10.0.10.3/24"), Loopback0: up("192.0.2.1/32") },
    initialConfig: config("interface e0/0", "ip ospf priority 0", "exit", "router ospf 1", "network 0.0.0.0 255.255.255.255 area 0") };
  const hint = config("router ospf 1", "network 10.0.10.0 0.0.0.255 area 0");
  const definition = lab([gateway, router], [link("S", "Ethernet0/1", "R", "Ethernet0/0")], [
    task("S", hint, { type: "ospf_neighbor", value: "R" }, { type: "ospf_dr", interface: "Vlan10" },
      { type: "ospf_route", value: "192.0.2.1/32" }), task("S", "", ping("192.0.2.1")),
  ]);
  assert.equal((await simulate(definition, {}, "validate")).valid, true);
  const commands = journal("S", hint + "\n" + config("interface e0/1", "switchport access vlan 20"));
  assert.equal((await simulate(definition, { journal: commands }, "grade")).score, 0);
});

test("IPv6 floating routes switch paths after shutdown and require a return gateway", async () => {
  const devices = [
    { name: "R", type: "router", interfaces: { E1: up(null, "2001:db8:1::1/64"), E2: up(null, "2001:db8:2::1/64") } },
    { name: "Edge", type: "router", interfaces: { E1: up(null, "2001:db8:1::2/64"), E2: up(null, "2001:db8:2::2/64"),
      E3: up(null, "2001:db8:3::1/64") }, initialConfig: config("ipv6 unicast-routing") },
    { name: "PC", type: "host", interfaces: { eth0: up(null, "2001:db8:3::2/64") }, gateway6: "2001:db8:3::1" },
  ];
  const hint = config("ipv6 route 2001:db8:3::/64 2001:db8:2::2 20", "ipv6 route 2001:db8:3::/64 2001:db8:1::2");
  const definition = lab(devices, [link("R", "E1", "Edge", "E1"), link("R", "E2", "Edge", "E2"), link("Edge", "E3", "PC", "eth0")],
    [task("R", hint, ping("2001:db8:3::2"))]);
  const state = { journal: journal("R", hint) };
  const trace = () => simulate(definition, state, "command", { device: "R", command: "traceroute 2001:db8:3::2" });
  assert.match((await trace()).output, /1 +2001:db8:1::2/);
  state.journal.push(...journal("R", config("interface E1", "shutdown")));
  assert.match((await trace()).output, /1 +2001:db8:2::2/);
  assert.equal((await simulate(definition, state, "grade")).score, 100);
  delete definition.devices[2].gateway6;
  assert.equal((await simulate(definition, state, "grade")).score, 0);
});
