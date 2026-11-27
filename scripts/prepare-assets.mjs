import { cp, mkdir, access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasmSrc = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const wasmDest = join(root, "public", "wasm");
const models = [
  {
    dest: join(root, "public", "models", "hand_landmarker.task"),
    url: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
    label: "Hand landmarker",
  },
  {
    dest: join(root, "public", "models", "face_landmarker.task"),
    url: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    label: "Face landmarker",
  },
];

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  await mkdir(join(root, "public", "models"), { recursive: true });

  if (await exists(wasmSrc)) {
    await cp(wasmSrc, wasmDest, { recursive: true, force: true });
    console.log("[assets] MediaPipe WASM copied to public/wasm");
  } else {
    console.warn("[assets] MediaPipe WASM not found; install dependencies first.");
  }

  const { writeFile } = await import("node:fs/promises");
  for (const model of models) {
    if (await exists(model.dest)) {
      console.log(`[assets] ${model.label} model already present`);
      continue;
    }
    try {
      console.log(`[assets] Downloading ${model.label.toLowerCase()} model...`);
      const response = await fetch(model.url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      await writeFile(model.dest, buffer);
      console.log(`[assets] Model saved (${(buffer.length / 1048576).toFixed(1)} MB)`);
    } catch (error) {
      console.warn(`[assets] ${model.label} download failed: ${error.message}`);
      console.warn("[assets] Recognition will be unavailable until the model is present.");
    }
  }
}

main().catch((error) => {
  console.warn("[assets] Asset preparation skipped:", error.message);
});
