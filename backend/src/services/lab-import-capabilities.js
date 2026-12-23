import { SUPPORTED_NETSIM_RULE_TYPES } from "./netsim-validation.js";

// These identifiers describe executable simulator behavior, not certification topics.
export const LAB_IMPORT_CAPABILITIES = [
  "engine:netsim-v1",
  "device:router", "device:switch", "device:host",
  "interaction:console", "interaction:physical-links",
  "feature:switch-ipv4-acl", "feature:local-vty", "feature:dhcp-snooping-mac-verification",
  "feature:ntp-configuration", "feature:ssh-configuration", "feature:dhcp-relay-basic", "feature:dhcp-client-basic", "feature:dhcp-snooping-option82", "feature:switch-ospf-configuration", "feature:acl-log-configuration",
  ...SUPPORTED_NETSIM_RULE_TYPES.map(type => `rule:${type}`),
];

const known = new Set(LAB_IMPORT_CAPABILITIES);
const unique = values => [...new Set(values)];

export function labSourceReviewNotes(definition) {
  const review = definition?.importReview;
  if (!review || typeof review !== "object" || Array.isArray(review)) return [];
  const notes = [];
  if (review.sourceCoverage !== "complete") notes.push("Confirm the entire source exercise is modeled before publishing");
  for (const assumption of Array.isArray(review.assumptions) ? review.assumptions : [])
    if (typeof assumption === "string" && assumption.trim()) notes.push(`Check against source: ${assumption.trim()}`);
  for (const requirement of Array.isArray(review.unresolvedRequirements) ? review.unresolvedRequirements : [])
    if (typeof requirement === "string" && requirement.trim()) notes.push(`Confirm simulator support: ${requirement.trim()}`);
  return unique(notes);
}

export function labCapabilityIssues(definition) {
  const issues = [];
  const review = definition?.importReview;
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    return ["Import review: add importReview with sourceCoverage, requiredCapabilities, assumptions and unresolvedRequirements"];
  }
  if (!["complete", "partial"].includes(review.sourceCoverage)) issues.push("Import review: sourceCoverage must be complete or partial");
  for (const field of ["requiredCapabilities", "assumptions", "unresolvedRequirements"]) {
    if (!Array.isArray(review[field]) || review[field].some(value => typeof value !== "string" || !value.trim()))
      issues.push(`Import review: ${field} must be an array of nonempty strings`);
  }
  for (const capability of Array.isArray(review.requiredCapabilities) ? review.requiredCapabilities : []) {
    if (!known.has(capability)) issues.push(`Unsupported capability: ${capability}`);
  }
  if (Array.isArray(review.requiredCapabilities)) {
    const declared = new Set(review.requiredCapabilities);
    const used = ["engine:netsim-v1"];
    for (const device of Array.isArray(definition.devices) ? definition.devices : []) {
      if (device?.type) used.push(`device:${device.type}`);
      if (device?.console !== false) used.push("interaction:console");
    }
    if (Array.isArray(definition.links) && definition.links.length) used.push("interaction:physical-links");
    for (const task of Array.isArray(definition.tasks) ? definition.tasks : [])
      for (const rule of Array.isArray(task?.rules) ? task.rules : [])
        if (rule?.type) used.push(`rule:${rule.type}`);
    const commands = [
      ...(Array.isArray(definition.devices) ? definition.devices : []).map(device => ({ device, text: device?.initialConfig || "" })),
      ...(Array.isArray(definition.tasks) ? definition.tasks : []).map(task => ({ device: (Array.isArray(definition.devices) ? definition.devices : []).find(device => device?.name === task?.device), text: task?.hint || "" })),
    ];
    for (const { device, text } of commands) {
      if (device?.type === "switch" && /(?:^|\n)\s*ip route\s/im.test(text))
        issues.push(`${device.name}: Layer 3 switch static routing is not supported by this simulator`);
      if (device?.type === "router" && /(?:^|\n)\s*encapsulation dot1q\b/im.test(text))
        issues.push(`${device.name}: router 802.1Q subinterfaces are not supported by this simulator`);
      if (device?.type === "switch" && /(?:^|\n)\s*(?:ip access-list |ip access-group )/im.test(text)) used.push("feature:switch-ipv4-acl");
      if (device?.type === "switch" && /(?:^|\n)\s*router ospf \d+/im.test(text)) used.push("feature:switch-ospf-configuration");
      if (/(?:^|\n)\s*(?:permit|deny)\s+\S+\s+[^\n]*\s+log(?:-input)?\s*$/im.test(text)) used.push("feature:acl-log-configuration");
      if (/(?:^|\n)\s*(?:line vty |username \S+ privilege \d+ algorithm-type (?:scrypt|sha256) secret )/im.test(text)) used.push("feature:local-vty");
      if (/(?:^|\n)\s*ip dhcp snooping verify mac-address\b/im.test(text)) used.push("feature:dhcp-snooping-mac-verification");
      if (/(?:^|\n)\s*ntp (?:server|master|source)\b/im.test(text)) used.push("feature:ntp-configuration");
      if (/(?:^|\n)\s*(?:ip ssh |crypto key generate rsa |ip domain-name )/im.test(text)) used.push("feature:ssh-configuration");
      if (/(?:^|\n)\s*ip helper-address\b/im.test(text)) used.push("feature:dhcp-relay-basic");
      if (/(?:^|\n)\s*ip address dhcp\b/im.test(text)) used.push("feature:dhcp-client-basic");
      if (/(?:^|\n)\s*no ip dhcp snooping information option\b/im.test(text)) used.push("feature:dhcp-snooping-option82");
    }
    for (const capability of unique(used)) if (known.has(capability) && !declared.has(capability))
      issues.push(`Undeclared capability used by lab: ${capability}`);
  }
  if (definition?.engine !== "netsim-v1") issues.push("Unsupported import engine: verified imports require netsim-v1");
  for (const [index, task] of (Array.isArray(definition?.tasks) ? definition.tasks : []).entries()) {
    if (!task?.hint?.trim() && !(Array.isArray(task?.rules) && task.rules.length))
      issues.push(`Task ${index + 1}: add executable reference solution commands in hint or an explicit outcome check`);
  }
  return unique(issues);
}
