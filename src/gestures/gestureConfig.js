// Shared gesture metadata. The detector produces the keys below; bindings decide
// what each detected gesture actually does.

export const GESTURES = {
  "open-palm": {
    icon: "✋",
    setting: "enableOpenPalm",
    defaultLabel: "SYSTEM SCAN",
    defaultAction: "overview",
    defaultValue: "SYSTEM SWEEP COMPLETE · ALL SUBSYSTEMS NOMINAL",
  },
  fist: {
    icon: "✊",
    setting: "enableFist",
    defaultLabel: "TOGGLE AIR MODE",
    defaultAction: "toggle-air",
    defaultValue: "",
  },
  point: {
    icon: "☝",
    setting: "enablePoint",
    defaultLabel: "FOCUS CONSOLE",
    defaultAction: "focus-chat",
    defaultValue: "",
  },
  peace: {
    icon: "✌",
    setting: "enablePeace",
    defaultLabel: "CYCLE PANEL",
    defaultAction: "next-panel",
    defaultValue: "",
  },
  "thumbs-up": {
    icon: "👍",
    setting: "enableThumbsUp",
    defaultLabel: "SEND COMMAND",
    defaultAction: "send-draft",
    defaultValue: "",
  },
  pinch: {
    icon: "🤏",
    setting: "enablePinch",
    defaultLabel: "SELECT / EXECUTE",
    defaultAction: "pinch",
    defaultValue: "SELECTION REGISTERED",
  },
};

export const GESTURE_ACTIONS = [
  { id: "overview", label: "System sweep", hint: "Toast + scroll the vitals panel" },
  { id: "toggle-air", label: "Toggle air control", hint: "Switch the fingertip cursor on or off" },
  { id: "focus-chat", label: "Focus AI console", hint: "Bring the OpenCode chat into focus" },
  { id: "focus-vitals", label: "Focus vitals", hint: "Highlight the telemetry panel" },
  { id: "focus-terminal", label: "Focus terminal", hint: "Switch to and highlight the shell console" },
  { id: "focus-gesture", label: "Focus gesture deck", hint: "Highlight the camera panel" },
  { id: "focus-neural", label: "Focus neural core", hint: "Open the memory and system network visualizer" },
  { id: "focus-telegram", label: "Focus Telegram", hint: "Open the Telegram message bridge" },
  { id: "next-panel", label: "Cycle focus", hint: "Move focus to the next dashboard panel" },
  { id: "send-draft", label: "Send chat draft", hint: "Send whatever is currently typed in the composer" },
  { id: "clear-draft", label: "Clear chat draft", hint: "Empty the composer without sending" },
  { id: "chat-prompt", label: "Send preset prompt", hint: "Send stored text to OpenCode", valueLabel: "Preset prompt", valueHint: "This text is sent to OpenCode when the gesture fires", placeholder: "Reply with a short status update" },
  { id: "terminal-command", label: "Run terminal command", hint: "Type a stored command into the shell", valueLabel: "Terminal command", valueHint: "Executed on the host through the local shell", placeholder: "goliath status" },
  { id: "custom-toast", label: "Custom message", hint: "Show your own text as a toast", valueLabel: "Toast message", valueHint: "Any short status or reminder text", placeholder: "SYSTEM CHECK COMPLETE" },
  { id: "toggle-settings", label: "Toggle settings", hint: "Open or close the settings window" },
  { id: "theme-cycle", label: "Cycle accent color", hint: "Move to the next dashboard theme" },
  { id: "pinch", label: "Air selection", hint: "Pinch/click behavior for the cursor" },
];

const LEGACY_ACTIONS = {
  focus: "focus-chat",
  send: "send-draft",
};

export function defaultBinding(gestureName) {
  const meta = GESTURES[gestureName];
  if (!meta) return null;
  return { action: meta.defaultAction, label: meta.defaultLabel, value: meta.defaultValue };
}

export function resolveBinding(gestureSettings, gestureName) {
  const meta = GESTURES[gestureName];
  if (!meta) return null;
  const fallback = defaultBinding(gestureName);
  const saved = gestureSettings?.bindings?.[gestureName] || {};
  const action = LEGACY_ACTIONS[saved.action] || saved.action || fallback.action;
  return {
    ...fallback,
    ...saved,
    action,
    label: String(saved.label || fallback.label).slice(0, 48),
    value: String(saved.value ?? fallback.value ?? "").slice(0, 500),
  };
}

export function actionDefinition(actionId) {
  return GESTURE_ACTIONS.find((action) => action.id === actionId) || null;
}
