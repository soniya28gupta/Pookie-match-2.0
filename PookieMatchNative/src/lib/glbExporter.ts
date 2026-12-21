import './hermesPolyfills';
import * as THREE from 'three';

function padTo4Bytes(len: number): number {
  return (len + 3) & ~3;
}

function encodeUtf8(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0xd800 || code >= 0xe000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      i += 1;
      code = 0x10000 + (((code & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

/**
 * Pure TypeScript glTF 2.0 Binary (.glb) serializer compatible with React Native / Hermes
 * (avoids browser-only Blob / FileReader.readAsArrayBuffer used by Three.js GLTFExporter).
 */
export function buildGlbFromGroup(root: THREE.Object3D): Uint8Array {
  root.updateMatrixWorld(true);

  const binChunks: Uint8Array[] = [];
  let binOffset = 0;

  const bufferViews: any[] = [];
  const accessors: any[] = [];
  const materials: any[] = [];
  const materialIndexMap = new Map<string, number>();
  const meshes: any[] = [];
  const nodes: any[] = [];
  const rootChildren: number[] = [];

  const appendBin = (bytes: Uint8Array): { byteOffset: number; byteLength: number } => {
    const start = binOffset;
    const paddedLen = padTo4Bytes(bytes.byteLength);
    if (paddedLen === bytes.byteLength) {
      binChunks.push(bytes);
    } else {
      const padded = new Uint8Array(paddedLen);
      padded.set(bytes);
      binChunks.push(padded);
    }
    binOffset += paddedLen;
    return { byteOffset: start, byteLength: bytes.byteLength };
  };

  const getMaterialIndex = (mat: THREE.Material | THREE.Material[]): number => {
    const m = Array.isArray(mat) ? mat[0] : mat;
    const std = m as THREE.MeshStandardMaterial;
    const color = std?.color ? [std.color.r, std.color.g, std.color.b, std.opacity ?? 1] : [1, 1, 1, 1];
    const roughness = typeof std?.roughness === 'number' ? std.roughness : 0.6;
    const metalness = typeof std?.metalness === 'number' ? std.metalness : 0.1;
    const key = `${color.map((n) => n.toFixed(3)).join(',')}|${roughness.toFixed(2)}|${metalness.toFixed(2)}`;
    const existing = materialIndexMap.get(key);
    if (existing !== undefined) return existing;
    const idx = materials.length;
    materials.push({
      pbrMetallicRoughness: {
        baseColorFactor: color,
        metallicFactor: metalness,
        roughnessFactor: roughness,
      },
      ...(color[3] < 0.99 ? { alphaMode: 'BLEND' } : {}),
    });
    materialIndexMap.set(key, idx);
    return idx;
  };

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;

    const geom = mesh.geometry;
    const posAttr = geom.getAttribute('position');
    if (!posAttr || posAttr.count === 0) return;

    const posArray = new Float32Array(posAttr.count * 3);
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    const v = new THREE.Vector3();

    for (let i = 0; i < posAttr.count; i += 1) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
      posArray[i * 3] = v.x;
      posArray[i * 3 + 1] = v.y;
      posArray[i * 3 + 2] = v.z;
      if (v.x < minX) minX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.z < minZ) minZ = v.z;
      if (v.x > maxX) maxX = v.x;
      if (v.y > maxY) maxY = v.y;
      if (v.z > maxZ) maxZ = v.z;
    }

    const posView = appendBin(new Uint8Array(posArray.buffer));
    const posBvIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: posView.byteOffset,
      byteLength: posView.byteLength,
      target: 34962,
    });
    const posAccIdx = accessors.length;
    accessors.push({
      bufferView: posBvIdx,
      componentType: 5126,
      count: posAttr.count,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });

    const attributes: Record<string, number> = { POSITION: posAccIdx };

    const normAttr = geom.getAttribute('normal');
    if (normAttr && normAttr.count === posAttr.count) {
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
      const normArray = new Float32Array(normAttr.count * 3);
      for (let i = 0; i < normAttr.count; i += 1) {
        v.fromBufferAttribute(normAttr, i).applyMatrix3(normalMatrix).normalize();
        normArray[i * 3] = v.x;
        normArray[i * 3 + 1] = v.y;
        normArray[i * 3 + 2] = v.z;
      }
      const normView = appendBin(new Uint8Array(normArray.buffer));
      const normBvIdx = bufferViews.length;
      bufferViews.push({
        buffer: 0,
        byteOffset: normView.byteOffset,
        byteLength: normView.byteLength,
        target: 34962,
      });
      const normAccIdx = accessors.length;
      accessors.push({
        bufferView: normBvIdx,
        componentType: 5126,
        count: normAttr.count,
        type: 'VEC3',
      });
      attributes.NORMAL = normAccIdx;
    }

    const primitive: Record<string, any> = {
      attributes,
      material: getMaterialIndex(mesh.material),
    };

    const indexAttr = geom.getIndex();
    if (indexAttr && indexAttr.count > 0) {
      const useUint32 = posAttr.count > 65535;
      const idxTyped = useUint32
        ? new Uint32Array(indexAttr.count)
        : new Uint16Array(indexAttr.count);
      for (let i = 0; i < indexAttr.count; i += 1) {
        idxTyped[i] = indexAttr.getX(i);
      }
      const idxView = appendBin(new Uint8Array(idxTyped.buffer));
      const idxBvIdx = bufferViews.length;
      bufferViews.push({
        buffer: 0,
        byteOffset: idxView.byteOffset,
        byteLength: idxView.byteLength,
        target: 34963,
      });
      const idxAccIdx = accessors.length;
      accessors.push({
        bufferView: idxBvIdx,
        componentType: useUint32 ? 5125 : 5123,
        count: indexAttr.count,
        type: 'SCALAR',
      });
      primitive.indices = idxAccIdx;
    }

    const meshIdx = meshes.length;
    meshes.push({ primitives: [primitive] });
    const nodeIdx = nodes.length;
    nodes.push({ mesh: meshIdx, name: mesh.name || `Mesh_${meshIdx}` });
    rootChildren.push(nodeIdx);
  });

  const gltfJson = {
    asset: { version: '2.0', generator: 'PookieMatch Native GLB Exporter' },
    scene: 0,
    scenes: [{ nodes: rootChildren }],
    nodes,
    meshes,
    materials,
    bufferViews,
    accessors,
    buffers: [{ byteLength: binOffset }],
  };

  const jsonRaw = encodeUtf8(JSON.stringify(gltfJson));
  const jsonPaddedLen = padTo4Bytes(jsonRaw.byteLength);
  const jsonBytes = new Uint8Array(jsonPaddedLen);
  jsonBytes.set(jsonRaw);
  for (let i = jsonRaw.byteLength; i < jsonPaddedLen; i += 1) {
    jsonBytes[i] = 0x20;
  }

  const totalLen = 12 + 8 + jsonPaddedLen + 8 + binOffset;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);

  // Header
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, totalLen, true);

  // JSON Chunk
  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(jsonBytes, 20);

  // BIN Chunk
  const binChunkHeaderOffset = 20 + jsonPaddedLen;
  view.setUint32(binChunkHeaderOffset, binOffset, true);
  view.setUint32(binChunkHeaderOffset + 4, 0x004e4942, true); // 'BIN\0'
  let cursor = binChunkHeaderOffset + 8;
  for (const chunk of binChunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  return out;
}
