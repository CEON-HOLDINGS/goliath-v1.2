function matchText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripFiller(value) {
  return value.replace(/^(?:ok|okay|please|hey|hello|goliath)\s+/, "").trim();
}

const FIXED_COMMANDS = [
  {
    actions: ["focus-chat"],
    patterns: [
      /^(?:open|focus|show|go to)\s+(?:the\s+)?(?:ai\s+)?(?:console|chat|command console)$/,
      /^(?:ai\s+)?console$/,
      /^chat$/,
    ],
  },
  {
    actions: ["focus-vitals"],
    patterns: [/^(?:open|focus|show)\s+(?:the\s+)?(?:system\s+)?vitals?$/, /^system scan$/, /^vitals?$/],
  },
  {
    actions: ["focus-terminal"],
    patterns: [/^(?:open|focus|show|start)\s+(?:the\s+)?terminal$/, /^terminal$/],
  },
  {
    actions: ["focus-neural"],
    patterns: [
      /^(?:open|focus|show)\s+(?:the\s+)?(?:neural|neural core|neural network)$/,
      /^neural(?: core)?$/,
    ],
  },
  {
    actions: ["focus-telegram"],
    patterns: [/^(?:open|focus|show)\s+(?:the\s+)?telegram$/, /^telegram$/],
  },
  {
    actions: ["focus-gesture"],
    patterns: [/^(?:open|focus|show)\s+(?:the\s+)?(?:gesture|gesture deck|camera)$/, /^gesture(?: deck)?$/],
  },
  {
    actions: ["next-panel"],
    patterns: [/^(?:next|cycle|switch)\s+(?:panel|subsystem|view)$/, /^next$/],
  },
  {
    actions: ["clear-draft"],
    patterns: [/^(?:clear|empty|wipe)\s+(?:the\s+)?(?:chat|draft|console|input)$/, /^clear$/],
  },
  {
    actions: ["send-draft"],
    patterns: [/^(?:send|submit|execute)\s+(?:the\s+)?(?:draft|command)$/, /^send it$/],
  },
  {
    actions: ["toggle-settings"],
    patterns: [
      /^(?:open|close|toggle|show)\s+(?:the\s+)?settings?$/,
      /^settings?$/,
    ],
  },
  {
    actions: ["theme-cycle"],
    patterns: [/^(?:cycle|change|next|rotate)\s+(?:the\s+)?(?:theme|accent|color)$/],
  },
  {
    actions: ["custom-toast"],
    value: "SYSTEM SWEEP COMPLETE · ALL SUBSYSTEMS NOMINAL",
    patterns: [/^status report$/, /^system status$/, /^system sweep$/],
  },
];

/**
 * Convert a recognized voice phrase into an existing dashboard action.
 * Unknown phrases become chat text so the AI Console can interpret them.
 */
export function parseVoiceCommand(rawText, options = {}) {
  const displayText = String(rawText || "").replace(/\s+/g, " ").trim();
  const normalized = stripFiller(matchText(displayText));
  if (!normalized) return null;

  for (const entry of FIXED_COMMANDS) {
    if (entry.patterns.some((pattern) => pattern.test(normalized))) {
      return {
        action: entry.actions[0],
        value: entry.value || "",
        label: "VOICE",
      };
    }
  }

  const terminal = normalized.match(/^(?:run|terminal|shell|execute)\s+(.+)$/);
  if (terminal?.[1]) {
    return { action: "terminal-command", value: terminal[1], label: "VOICE" };
  }

  const send = normalized.match(/^(?:send|ask|tell|message|prompt)\s+(.+)$/);
  if (send?.[1]) {
    return { action: "send-text", value: send[1], label: "VOICE" };
  }

  return {
    action: options.autoSend === false ? "set-draft" : "send-text",
    value: displayText,
    label: "VOICE",
  };
}

export default parseVoiceCommand;
