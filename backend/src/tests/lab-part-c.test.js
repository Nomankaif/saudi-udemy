import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { validateLab } from "../services/lab.service.js";
import { simulate } from "../services/netsim.service.js";
import { labCapabilityIssues } from "../services/lab-import-capabilities.js";
import { applyImportDetails } from "../services/lab-import-details.js";
import { bulkImportIssues } from "../services/import-review.js";
import { labExclusionReasons, parseLabJsonDocument, verifyLabCandidate } from "../services/lab-import.service.js";
import Lab from "../models/lab.model.js";

const lab = {
  engine: "netsim-v1", title: "Switch security configuration", category: "Cisco", subcategory: "CCNA",
  instructions: "Configure a switch ACL, VTY access, and DHCP snooping.", topology: "PC1 and PC2 connect to SW1.",
  devices: [
    { name: "SW1", type: "switch", interfaces: { "Ethernet0/0": { status: "up" }, "Ethernet0/1": { status: "up" } } },
    { name: "PC1", type: "host", gateway: "10.0.0.1", interfaces: { eth0: { status: "up", ip: "10.0.0.2/24" } }, console: false },
    { name: "PC2", type: "host", gateway: "10.0.0.1", interfaces: { eth0: { status: "up", ip: "10.0.0.3/24" } }, console: false },
  ],
  links: [
    { fromDevice: "SW1", fromInterface: "Ethernet0/0", toDevice: "PC1", toInterface: "eth0" },
    { fromDevice: "SW1", fromInterface: "Ethernet0/1", toDevice: "PC2", toInterface: "eth0" },
  ],
  tasks: [
    { device: "SW1", text: "Block ICMP from PC1 with a named ACL.", points: 10,
      hint: "enable\nconfigure terminal\nip access-list extended BLOCK_ICMP\ndeny icmp any any\npermit ip any any\nexit\ninterface Ethernet0/0\nip access-group BLOCK_ICMP in\nend", rules: [] },
    { device: "SW1", text: "Configure local VTY login and DHCP snooping MAC verification.", points: 10,
      hint: "enable\nconfigure terminal\nusername WebTech privilege 15 algorithm-type scrypt secret G0ld3n\nline vty 0 4\nlogin local\ntransport input telnet\nexit\nip dhcp snooping vlan 100,200\nip dhcp snooping verify mac-address\nend", rules: [] },
    { device: "PC1", text: "Verify the ingress ACL blocks traffic from PC1.", points: 10,
      hint: "", rules: [{ type: "ping", value: "10.0.0.3", expect: "fail" }] },
  ],
  access: "FREE", durationMinutes: 60,
  importReview: { sourceCoverage: "complete", assumptions: [], unresolvedRequirements: [], requiredCapabilities: ["engine:netsim-v1", "device:switch", "device:host", "interaction:console", "interaction:physical-links", "feature:switch-ipv4-acl", "feature:local-vty", "feature:dhcp-snooping-mac-verification", "rule:ping"] },
};

test("Part C switch ACL, VTY and DHCP snooping commands validate and grade", { timeout: 30000 }, async () => {
  assert.deepEqual(labCapabilityIssues(lab), []);
  const definition = validateLab(lab);
  const baseline = await simulate(definition, {}, "grade");
  const reference = await simulate(definition, {}, "validate");
  assert.equal(baseline.score, 0);
  assert.deepEqual(reference.errors, []);
  assert.equal(reference.score, 100);
  const journal = lab.tasks.flatMap(task => task.hint.split("\n").map(command => ({ device: task.device, command })));
  const wrong = await simulate(definition, { journal: journal.filter(entry => entry.command !== "ip access-group BLOCK_ICMP in") }, "grade");
  assert.equal(wrong.tasks[0].passed, false);
  const command = await simulate(definition, { journal }, "command", { device: "SW1", command: "show running-config" });
  assert.match(command.output, /ip access-list extended BLOCK_ICMP/);
  assert.match(command.output, /line vty 0 4/);
  assert.match(command.output, /ip dhcp snooping verify mac-address/);
});

test("reference verification names the failed outcome check", { timeout: 30000 }, async () => {
  const broken = structuredClone(lab);
  broken.tasks[2].rules[0].expect = "success";
  const result = await verifyLabCandidate({ definition: broken, inventoryIssues: [], reviewed: false });
  assert.equal(result.verification.status, "FAILED");
  assert.ok(result.verification.issues.some(issue => issue.includes("reference fails ping 10.0.0.3")));
});

test("router traceroute shows the actual routed hops", { timeout: 30000 }, async () => {
  const definition = validateLab({
    engine: "netsim-v1", title: "Router traceroute", category: "Cisco", subcategory: "CCNA", access: "FREE", durationMinutes: 30,
    devices: [
      { name: "R1", type: "router", interfaces: { "Ethernet0/0": { status: "up", ip: "10.0.12.1/30" } }, initialConfig: "enable\nconfigure terminal\nip route 10.0.30.0 255.255.255.0 10.0.12.2\nend" },
      { name: "R2", type: "router", interfaces: { "Ethernet0/0": { status: "up", ip: "10.0.12.2/30" }, "Ethernet0/1": { status: "up", ip: "10.0.23.2/30" } }, initialConfig: "enable\nconfigure terminal\nip route 10.0.30.0 255.255.255.0 10.0.23.3\nend" },
      { name: "R3", type: "router", interfaces: { "Ethernet0/0": { status: "up", ip: "10.0.23.3/30" }, "Ethernet0/1": { status: "up", ip: "10.0.30.1/24" } }, initialConfig: "enable\nconfigure terminal\nip route 10.0.12.0 255.255.255.252 10.0.23.2\nend" },
      { name: "PC1", type: "host", gateway: "10.0.30.1", interfaces: { eth0: { status: "up", ip: "10.0.30.10/24" } }, console: false },
    ],
    links: [
      { fromDevice: "R1", fromInterface: "Ethernet0/0", toDevice: "R2", toInterface: "Ethernet0/0" },
      { fromDevice: "R2", fromInterface: "Ethernet0/1", toDevice: "R3", toInterface: "Ethernet0/0" },
      { fromDevice: "R3", fromInterface: "Ethernet0/1", toDevice: "PC1", toInterface: "eth0" },
    ],
    tasks: [{ device: "R1", text: "Save the route.", points: 10, hint: "enable\nwrite memory", rules: [{ type: "saved" }] }],
  });
  const response = await simulate(definition, {}, "command", { device: "R1", command: "traceroute 10.0.30.10" });
  assert.match(response.output, /1\s+10\.0\.12\.2[\s\S]*2\s+10\.0\.23\.3[\s\S]*3\s+10\.0\.30\.10/);
});

test("ACL log-input is retained for configuration grading", { timeout: 30000 }, async () => {
  const withLogInput = structuredClone(lab);
  withLogInput.tasks[0].hint = withLogInput.tasks[0].hint.replace("deny icmp any any", "deny icmp any any log-input");
  const definition = validateLab(withLogInput);
  const checked = await simulate(definition, {}, "validate");
  assert.deepEqual(checked.errors, []);
  assert.equal(checked.score, 100);
  const journal = withLogInput.tasks[0].hint.split("\n").map(command => ({ device: "SW1", command }));
  const output = await simulate(definition, { journal }, "command", { device: "SW1", command: "show running-config" });
  assert.match(output.output, /deny icmp any any log-input/);
});

test("the shortened 19-item Part C sample imports as drafts with source gaps visible", { timeout: 180000 }, async () => {
  const file = fileURLToPath(new URL("../../../docs/import-examples/ccna-part-c-19.json", import.meta.url));
  const document = parseLabJsonDocument(readFileSync(file), "Cisco", "CCNA");
  assert.deepEqual(document.inventoryIssues, []);
  assert.equal(document.sourceExclusions.length, 0);
  assert.equal(document.candidates.length, 19);
  assert.equal(document.candidates.reduce((total, row) => total + row.definition.tasks.length, 0), 51);
  const rows = applyImportDetails(document.candidates, { title: "CCNA Part C", instructions: "Shared upload instructions", imageUrl: "", access: "FREE", durationMinutes: 60, examId: "" });
  const verified = [];
  for (const [index, row] of rows.entries()) {
    assert.equal(row.sourceId, `part-c-${index + 1}`);
    assert.deepEqual(row.errors, [], row.sourceId);
    const result = await verifyLabCandidate(row);
    assert.equal(result.verification.status, "PASSED", `${row.sourceId}: ${result.verification.issues.join("; ")}`);
    verified.push(result);
    await new Lab({ title: result.definition.title, category: "Cisco", subcategory: "CCNA", draft: validateLab(result.definition), status: "DRAFT", importSourceHash: "part-c-check", importSourceNumber: result.sourceNumber, sourceReview: { status: "PENDING", notes: [], sourcePages: result.sourcePages } }).validate();
    if (index < 18 && result.definition.importReview.sourceCoverage === "partial")
      assert.ok(result.definition.importReview.unresolvedRequirements.length, row.sourceId);
  }
  assert.deepEqual(bulkImportIssues(verified, "Lab", true, labExclusionReasons), []);
  assert.equal(document.candidates[18].definition.importReview.sourceCoverage, "complete");
});

test("a switch SVI relays DHCP to a router pool and a router client receives a lease", { timeout: 30000 }, async () => {
  const definition = validateLab({
    engine: "netsim-v1", title: "DHCP relay", category: "Cisco", subcategory: "CCNA", access: "FREE", durationMinutes: 30,
    devices: [
      { name: "SW1", type: "switch", interfaces: { "Ethernet0/0": { status: "up" }, "Ethernet0/1": { status: "up" }, "Ethernet0/2": { status: "up" }, Vlan100: { status: "up", ip: "10.0.100.1/24" } }, initialConfig: "enable\nconfigure terminal\nvlan 100\nexit\ninterface Ethernet0/0\nswitchport access vlan 100\nexit\ninterface Ethernet0/2\nswitchport access vlan 100\nend" },
      { name: "R2", type: "router", interfaces: { "Ethernet0/0": { status: "up", ip: "10.0.12.2/30" } }, initialConfig: "enable\nconfigure terminal\nip dhcp pool USERS\nnetwork 10.0.100.0 255.255.255.0\ndefault-router 10.0.100.1\nexit\nend" },
      { name: "PC1", type: "host", interfaces: { eth0: { status: "up" } } },
      { name: "R3", type: "router", interfaces: { "Ethernet0/0": { status: "up" } } },
    ],
    links: [
      { fromDevice: "SW1", fromInterface: "Ethernet0/0", toDevice: "PC1", toInterface: "eth0" },
      { fromDevice: "SW1", fromInterface: "Ethernet0/1", toDevice: "R2", toInterface: "Ethernet0/0" },
      { fromDevice: "SW1", fromInterface: "Ethernet0/2", toDevice: "R3", toInterface: "Ethernet0/0" },
    ],
    tasks: [
      { device: "SW1", text: "Configure the helper on VLAN 100.", points: 10, hint: "enable\nconfigure terminal\ninterface Vlan100\nip helper-address 10.0.12.2\nend", rules: [] },
      { device: "R3", text: "Obtain the address from DHCP.", points: 10, hint: "enable\nconfigure terminal\ninterface Ethernet0/0\nip address dhcp\nend", rules: [{ type: "dhcp_lease", interface: "Ethernet0/0", value: "10.0.100.0/24" }] },
      { device: "PC1", text: "Check that the PC receives a lease.", points: 10, hint: "", rules: [{ type: "dhcp_lease", value: "10.0.100.0/24" }] },
    ],
  });
  assert.equal((await simulate(definition, {}, "grade")).score, 0);
  const solved = await simulate(definition, {}, "validate");
  assert.deepEqual(solved.errors, []);
  assert.equal(solved.score, 100);
});
