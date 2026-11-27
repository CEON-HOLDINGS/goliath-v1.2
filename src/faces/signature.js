// Landmark pairs chosen for stability across expressions and head pose.
// Distances are normalised by inter-ocular width, so the signature is
// independent of distance from the camera and image scale.
const PAIRS = [
  [1, 4], [1, 168], [4, 152], [10, 152], [234, 454], [127, 357],
  [33, 133], [362, 263], [33, 362], [133, 263], [61, 291], [40, 270],
  [37, 267], [0, 152], [0, 10], [168, 152], [168, 10], [205, 425],
  [50, 280], [123, 352], [34, 139], [264, 389], [6, 197], [197, 195],
  [195, 5], [55, 285], [65, 295], [45, 275], [62, 292], [76, 306],
  [82, 312], [13, 14], [11, 12], [2, 98], [2, 327], [49, 279],
  [220, 440], [144, 373], [145, 374], [153, 383], [129, 358], [41, 271],
];

function pointDistance(a, b) {
  const dx = a.x - b.x;
  const dy = (a.y - b.y) * 0.75; // 4:3 camera frames
  const dz = a.z - b.z;
  return Math.hypot(dx, dy, dz);
}

export function computeSignature(landmarks) {
  if (!landmarks || landmarks.length < 468) return null;
  const reference = pointDistance(landmarks[33], landmarks[263]);
  if (!Number.isFinite(reference) || reference < 0.005) return null;
  const signature = PAIRS.map(([a, b]) =>
    Math.round((pointDistance(landmarks[a], landmarks[b]) / reference) * 100000) / 100000
  );
  return signature.some((value) => !Number.isFinite(value)) ? null : signature;
}

export function averageSignatures(signatures) {
  const valid = signatures.filter(Boolean);
  if (!valid.length) return null;
  const length = valid[0].length;
  return Array.from({ length }, (_, index) => {
    const sum = valid.reduce((total, signature) => total + (signature[index] || 0), 0);
    return Math.round((sum / valid.length) * 100000) / 100000;
  });
}

// Higher score means a closer match. Same-person samples score ~0.9+,
// different people typically score below ~0.7.
export function compareSignatures(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let total = 0;
  for (let index = 0; index < a.length; index += 1) {
    total += Math.abs(a[index] - b[index]);
  }
  const meanDifference = total / a.length;
  return Math.exp(-meanDifference * 9);
}
