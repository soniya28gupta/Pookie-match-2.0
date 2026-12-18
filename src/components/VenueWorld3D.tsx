import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Hand,
  KeyRound,
  Layers,
  MapPin,
  Move,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { playTone } from '../lib/feedback';
import { useTheme } from '../context/ThemeContext';
import type { MapObjectCatalogItem, SocialMapVenue, UserProfile, VenueObject3D } from '../types';

interface VenueWorld3DProps {
  venue: SocialMapVenue;
  distanceLabel?: string;
  isLiveLocation?: boolean;
  currentUser: UserProfile;
  wsLastEvent: { event: string; payload: Record<string, unknown>; ts: number } | null;
  onPointsUpdated: (newPoints: number, badges?: string[]) => void;
  onClose: () => void;
}

interface DropZoneSpec {
  id: string;
  shortLabel: string;
  label: string;
  emoji: string;
  color: string;
  pos: [number, number, number];
}

const DROP_ZONES: DropZoneSpec[] = [
  { id: 'zone-table', shortLabel: 'Table Drop', label: 'Table Drop Zone', emoji: '☕', color: '#ec4899', pos: [-3.8, 0, -2.5] },
  { id: 'zone-center', shortLabel: 'Center Stage', label: 'Center Showcase', emoji: '✨', color: '#f59e0b', pos: [0, 0, 0] },
  { id: 'zone-lounge', shortLabel: 'Lounge Corner', label: 'Lounge Corner', emoji: '🛋️', color: '#8b5cf6', pos: [3.8, 0, -2.5] },
  { id: 'zone-entrance', shortLabel: 'Entrance Mat', label: 'Entrance Mat', emoji: '💖', color: '#10b981', pos: [0, 0, 4.0] },
];

function findNearestDropZone(x: number, z: number, threshold = 1.65): DropZoneSpec | null {
  let best: DropZoneSpec | null = null;
  let bestD = threshold;
  for (const dz of DROP_ZONES) {
    const d = Math.hypot(x - dz.pos[0], z - dz.pos[2]);
    if (d <= bestD) {
      bestD = d;
      best = dz;
    }
  }
  return best;
}

function buildDropZonePad(dz: DropZoneSpec, resolvedTheme: string): THREE.Group {
  const g = new THREE.Group();
  g.position.set(dz.pos[0], 0.015, dz.pos[2]);

  // Outer glowing ring
  const outerRing = new THREE.Mesh(
    new THREE.RingGeometry(1.15, 1.32, 36),
    new THREE.MeshBasicMaterial({
      color: dz.color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })
  );
  outerRing.rotation.x = -Math.PI / 2;

  // Inner soft pad
  const pad = new THREE.Mesh(
    new THREE.CircleGeometry(1.14, 36),
    new THREE.MeshBasicMaterial({
      color: dz.color,
      transparent: true,
      opacity: resolvedTheme === 'dark' ? 0.16 : 0.14,
      depthWrite: false,
    })
  );
  pad.rotation.x = -Math.PI / 2;
  pad.position.y = -0.002;

  // Crisp 2D Canvas label baked on floor plaque
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = resolvedTheme === 'dark' ? 'rgba(22, 14, 36, 0.9)' : 'rgba(255, 255, 255, 0.92)';
  ctx.strokeStyle = dz.color;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(12, 14, 488, 100, 28);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = resolvedTheme === 'dark' ? '#ffffff' : '#1b1128';
  ctx.font = 'bold 40px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${dz.emoji} ${dz.shortLabel}`, 256, 66);

  const labelTex = new THREE.CanvasTexture(canvas);
  labelTex.colorSpace = THREE.SRGBColorSpace;
  const labelPlate = new THREE.Mesh(
    new THREE.PlaneGeometry(2.15, 0.54),
    new THREE.MeshBasicMaterial({
      map: labelTex,
      transparent: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  labelPlate.rotation.x = -Math.PI / 2;
  labelPlate.position.set(0, 0.012, 1.48);

  g.add(pad, outerRing, labelPlate);
  return g;
}

function buildCollectibleMesh(obj: VenueObject3D, isSelected: boolean): THREE.Group {
  const g = new THREE.Group();
  g.userData.objectId = obj.id;
  const primaryMat = new THREE.MeshStandardMaterial({
    color: obj.color,
    roughness: 0.25,
    metalness: 0.55,
  });
  const goldMat = new THREE.MeshStandardMaterial({ color: '#fbbf24', roughness: 0.2, metalness: 0.88 });

  // Ground halo ring (brightens when selected for drag-drop)
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(isSelected ? 0.56 : 0.48, isSelected ? 0.78 : 0.62, 28),
    new THREE.MeshBasicMaterial({
      color: isSelected ? '#ffffff' : obj.collectedBy ? '#64748b' : obj.color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: obj.collectedBy ? 0.15 : isSelected ? 0.92 : 0.62,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.025;
  g.add(ring);

  if (obj.modelType === 'chest') {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.52, 0.64), new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.65 }));
    base.position.y = 0.28;
    base.castShadow = true;
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.9, 14, 1, false, 0, Math.PI), new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.5 }));
    lid.rotation.z = Math.PI / 2;
    lid.position.y = 0.54;
    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.68), goldMat);
    clasp.position.y = 0.52;
    const bandL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.54, 0.67), goldMat);
    bandL.position.set(-0.3, 0.28, 0);
    const bandR = bandL.clone();
    bandR.position.x = 0.3;
    g.add(base, lid, clasp, bandL, bandR);
  } else if (obj.modelType === 'key') {
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.055, 10, 20), goldMat);
    bow.position.set(0, 0.68, 0);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.52, 12), goldMat);
    shaft.position.set(0, 0.35, 0);
    const tooth1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.06), goldMat);
    tooth1.position.set(0.08, 0.16, 0);
    g.add(bow, shaft, tooth1);
  } else if (obj.modelType === 'heart_gem') {
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.38, 1), new THREE.MeshPhysicalMaterial({ color: '#ec4899', roughness: 0.12, metalness: 0.25, clearcoat: 1 }));
    gem.position.y = 0.55;
    gem.scale.set(1.1, 1.25, 0.7);
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.04, 8, 20), goldMat);
    crown.rotation.x = Math.PI / 2;
    crown.position.y = 0.22;
    g.add(gem, crown);
  } else if (obj.modelType === 'gift') {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.58, 0.66), primaryMat);
    box.position.y = 0.31;
    const ribbon1 = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.6, 0.14), goldMat);
    ribbon1.position.y = 0.31;
    const ribbon2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.6, 0.7), goldMat);
    ribbon2.position.y = 0.31;
    const bow = new THREE.Mesh(new THREE.TorusKnotGeometry(0.14, 0.04, 32, 8), goldMat);
    bow.position.y = 0.66;
    g.add(box, ribbon1, ribbon2, bow);
  } else if (obj.modelType === 'mascot') {
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 14), primaryMat);
    body.position.y = 0.32;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 14), primaryMat);
    head.position.y = 0.72;
    const earL = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10), goldMat);
    earL.position.set(-0.18, 0.92, 0);
    const earR = earL.clone();
    earR.position.x = 0.18;
    g.add(body, head, earL, earR);
  } else if (obj.modelType === 'sticker') {
    // 2D Collectible Sticker Standee Card (with pedestal pin)
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 280;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 280);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.roundRect(14, 14, 228, 252, 42);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = obj.color;
    ctx.globalAlpha = 0.16;
    ctx.beginPath();
    ctx.arc(128, 118, 72, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.font = '104px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(obj.emoji || '💖', 128, 122);

    ctx.fillStyle = '#1b1128';
    ctx.font = 'bold 24px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(obj.name.slice(0, 14), 128, 232);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 1.04),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide })
    );
    plate.position.y = 0.68;
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.12, 16), goldMat);
    stand.position.y = 0.08;
    g.add(stand, plate);
  } else {
    const star = new THREE.Mesh(new THREE.IcosahedronGeometry(0.36, 0), goldMat);
    star.position.y = 0.56;
    g.add(star);
  }

  g.position.set(obj.position[0], obj.position[1], obj.position[2]);
  g.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2]);
  g.scale.setScalar(obj.scale || 1);
  if (obj.collectedBy) {
    g.visible = false;
  }
  return g;
}

export function VenueWorld3D({
  venue,
  distanceLabel,
  isLiveLocation,
  currentUser,
  wsLastEvent,
  onPointsUpdated,
  onClose,
}: VenueWorld3DProps) {
  const { resolvedTheme } = useTheme();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [objects, setObjects] = useState<VenueObject3D[]>([]);
  const [catalog, setCatalog] = useState<MapObjectCatalogItem[]>([]);
  const [mode, setMode] = useState<'place' | 'collect'>('place');
  const [itemFilter, setItemFilter] = useState<'all' | '3d' | 'sticker'>('all');
  const [placingItem, setPlacingItem] = useState<MapObjectCatalogItem | null>(null);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [hasSessionKey, setHasSessionKey] = useState(() =>
    currentUser.treasureInventory.some((i) => i.catalogId === 'cat-key')
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<string>('Drag any 3D or 2D item onto a glowing Drop Zone, or drag existing items to move');

  // Live catalog drag state (dragging an item card directly onto the 3D floor)
  const [catalogDrag, setCatalogDrag] = useState<{
    item: MapObjectCatalogItem;
    x: number;
    y: number;
    overArena: boolean;
  } | null>(null);

  const objectsRef = useRef<VenueObject3D[]>([]);
  objectsRef.current = objects;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const placingRef = useRef(placingItem);
  placingRef.current = placingItem;
  const selectedIdRef = useRef(selectedObjectId);
  selectedIdRef.current = selectedObjectId;

  const meshMapRef = useRef<Map<string, THREE.Group>>(new Map());
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const reticleRef = useRef<THREE.Mesh | null>(null);
  const draggingExistingRef = useRef<{
    id: string;
    moved: boolean;
    pos: [number, number, number];
  } | null>(null);

  function showToast(msg: string) {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3200);
  }

  useEffect(() => {
    apiFetch<{ catalog: MapObjectCatalogItem[] }>('/api/map/catalog')
      .then((res) => {
        setCatalog(res.catalog);
        setPlacingItem(res.catalog[2] || res.catalog[0] || null);
      })
      .catch(() => {});

    apiFetch<{ objects: VenueObject3D[] }>(`/api/map/venues/${encodeURIComponent(venue.id)}/scene`)
      .then((res) => setObjects(res.objects))
      .catch(() => {});
  }, [venue.id]);

  // Real-time multiplayer WebSocket sync for this venue
  useEffect(() => {
    if (!wsLastEvent) return;
    const { event, payload } = wsLastEvent;
    if (payload.venueId !== venue.id) return;
    if (event === 'venue:object_placed') {
      const obj = payload.object as VenueObject3D;
      setObjects((prev) => (prev.some((o) => o.id === obj.id) ? prev : [...prev, obj]));
    } else if (event === 'venue:object_updated') {
      const obj = payload.object as VenueObject3D;
      setObjects((prev) => prev.map((o) => (o.id === obj.id ? obj : o)));
    } else if (event === 'venue:object_deleted') {
      const oid = String(payload.objectId);
      setObjects((prev) => prev.filter((o) => o.id !== oid));
    } else if (event === 'venue:object_collected') {
      const oid = String(payload.objectId);
      setObjects((prev) =>
        prev.map((o) => (o.id === oid ? { ...o, collectedBy: String(payload.collectedBy) } : o))
      );
    }
  }, [wsLastEvent, venue.id]);

  async function collectObject(obj: VenueObject3D) {
    if (obj.collectedBy) return;
    try {
      const res = await apiFetch<{ points: number; pointsAwarded: number; badges: string[]; object: VenueObject3D }>(
        `/api/map/venues/${encodeURIComponent(venue.id)}/collect/${encodeURIComponent(obj.id)}`,
        {
          method: 'POST',
          body: JSON.stringify({ venueName: venue.name, hasArenaKey: hasSessionKey }),
        }
      );
      if (obj.catalogId === 'cat-key') {
        setHasSessionKey(true);
        playTone('unlock');
      } else {
        playTone(obj.requiresKey ? 'unlock' : 'collect');
      }
      setObjects((prev) => prev.map((o) => (o.id === obj.id ? res.object : o)));
      onPointsUpdated(res.points, res.badges);
      showToast(`Collected ${obj.name}! +${res.pointsAwarded} pts`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to collect item');
    }
  }

  async function placeObjectAt(pos: [number, number, number], item: MapObjectCatalogItem, zoneLabel?: string) {
    try {
      const res = await apiFetch<{ object: VenueObject3D }>(
        `/api/map/venues/${encodeURIComponent(venue.id)}/objects`,
        {
          method: 'POST',
          body: JSON.stringify({
            catalogId: item.id,
            position: pos,
            rotation: [0, 0, 0],
            scale: 1,
          }),
        }
      );
      playTone('collect');
      setObjects((prev) => (prev.some((o) => o.id === res.object.id) ? prev : [...prev, res.object]));
      setSelectedObjectId(res.object.id);
      showToast(
        zoneLabel
          ? `Dropped ${item.emoji} ${item.name} at ${zoneLabel}!`
          : `Dropped ${item.emoji} ${item.name} at (${pos[0]}, ${pos[2]})`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not place object');
    }
  }

  async function persistMovedObject(objId: string, newPos: [number, number, number]) {
    const obj = objectsRef.current.find((o) => o.id === objId);
    if (!obj) return;
    // Optimistically update local state right away
    setObjects((prev) => prev.map((o) => (o.id === objId ? { ...o, position: newPos } : o)));
    try {
      const res = await apiFetch<{ object: VenueObject3D }>(
        `/api/map/venues/${encodeURIComponent(venue.id)}/objects/${encodeURIComponent(obj.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            position: newPos,
            expectedVersion: obj.version,
          }),
        }
      );
      playTone('click');
      setObjects((prev) => prev.map((o) => (o.id === obj.id ? res.object : o)));
      const zone = findNearestDropZone(newPos[0], newPos[2]);
      showToast(zone ? `Moved ${obj.name} to ${zone.shortLabel}!` : `Moved ${obj.name} to (${newPos[0]}, ${newPos[2]})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not move item');
    }
  }

  async function updateSelectedTransform(deltaRotY = 0, deltaScale = 0) {
    const obj = objects.find((o) => o.id === selectedObjectId);
    if (!obj) return;
    try {
      const res = await apiFetch<{ object: VenueObject3D }>(
        `/api/map/venues/${encodeURIComponent(venue.id)}/objects/${encodeURIComponent(obj.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            position: obj.position,
            rotation: [obj.rotation[0], obj.rotation[1] + deltaRotY, obj.rotation[2]],
            scale: Math.max(0.6, Math.min(2.2, obj.scale + deltaScale)),
            expectedVersion: obj.version,
          }),
        }
      );
      setObjects((prev) => prev.map((o) => (o.id === obj.id ? res.object : o)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Transform update failed');
    }
  }

  async function deleteSelected() {
    if (!selectedObjectId) return;
    try {
      await apiFetch(`/api/map/venues/${encodeURIComponent(venue.id)}/objects/${encodeURIComponent(selectedObjectId)}`, {
        method: 'DELETE',
      });
      setObjects((prev) => prev.filter((o) => o.id !== selectedObjectId));
      setSelectedObjectId(null);
      showToast('Removed your placed item.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Only the creator can delete this item.');
    }
  }

  // Helper: Raycast screen client coords -> snapped arena floor coordinates + drop zone hint
  const floorPlane = useRef(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0));
  const raycasterRef = useRef(new THREE.Raycaster());
  const pointerVecRef = useRef(new THREE.Vector2());
  const hitVecRef = useRef(new THREE.Vector3());

  function projectClientToFloor(clientX: number, clientY: number): {
    pos: [number, number, number];
    zone: DropZoneSpec | null;
    inside: boolean;
  } | null {
    const renderer = rendererRef.current;
    const camera = cameraRef.current;
    if (!renderer || !camera) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    const insideCanvas =
      clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    if (!insideCanvas) return null;

    pointerVecRef.current.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerVecRef.current.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycasterRef.current.setFromCamera(pointerVecRef.current, camera);
    if (!raycasterRef.current.ray.intersectPlane(floorPlane.current, hitVecRef.current)) return null;

    const rawX = hitVecRef.current.x;
    const rawZ = hitVecRef.current.z;
    if (Math.hypot(rawX, rawZ) > 9.6) {
      return { pos: [0, 0, 0], zone: null, inside: false };
    }

    const zone = findNearestDropZone(rawX, rawZ, 1.55);
    if (zone) {
      return { pos: [zone.pos[0], 0, zone.pos[2]], zone, inside: true };
    }
    const sx = Math.round(rawX * 2) / 2;
    const sz = Math.round(rawZ * 2) / 2;
    return { pos: [sx, 0, sz], zone: null, inside: true };
  }

  // Sync objects & selection highlights into Three.js scene
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const existingIds = new Set(objects.map((o) => o.id));
    for (const [id, group] of meshMapRef.current.entries()) {
      if (!existingIds.has(id)) {
        scene.remove(group);
        meshMapRef.current.delete(id);
      }
    }
    for (const obj of objects) {
      // Skip rebuilding currently dragged object while user is actively moving it
      if (draggingExistingRef.current?.id === obj.id) continue;
      const prevGroup = meshMapRef.current.get(obj.id);
      if (prevGroup) scene.remove(prevGroup);
      const built = buildCollectibleMesh(obj, obj.id === selectedObjectId);
      scene.add(built);
      meshMapRef.current.set(obj.id, built);
    }
  }, [objects, selectedObjectId]);

  // Mount Three.js Interactive Arena
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 480;
    const renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    const bgHex = resolvedTheme === 'dark' ? '#120a21' : '#f4ebff';
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.024);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 100);
    camera.position.set(0, 8.2, 12.0);
    cameraRef.current = camera;

    const hemi = new THREE.HemisphereLight('#fff5fc', '#3b0764', 0.95);
    const key = new THREE.DirectionalLight('#fff8eb', 1.35);
    key.position.set(8, 14, 8);
    key.castShadow = !isSoftwareGl;
    scene.add(hemi, key);

    // Arena Floor & Grid
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(11, 11.4, 0.3, 48),
      new THREE.MeshStandardMaterial({
        color: resolvedTheme === 'dark' ? '#1e1233' : '#e9d8fd',
        roughness: 0.75,
        metalness: 0.1,
      })
    );
    floor.position.y = -0.15;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(18, 18, '#ec4899', resolvedTheme === 'dark' ? '#4c1d95' : '#c084fc');
    grid.position.y = 0.008;
    scene.add(grid);

    // Add 4 clearly labeled glowing Drop Zones onto the floor
    for (const dz of DROP_ZONES) {
      scene.add(buildDropZonePad(dz, resolvedTheme));
    }

    // Target Reticle (visible while dragging new or existing items over the floor)
    const reticle = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.76, 32),
      new THREE.MeshBasicMaterial({
        color: '#f43f5e',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.95,
      })
    );
    reticle.rotation.x = -Math.PI / 2;
    reticle.position.y = 0.035;
    reticle.visible = false;
    scene.add(reticle);
    reticleRef.current = reticle;

    // Initial objects
    for (const obj of objectsRef.current) {
      const built = buildCollectibleMesh(obj, obj.id === selectedIdRef.current);
      scene.add(built);
      meshMapRef.current.set(obj.id, built);
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.maxPolarAngle = Math.PI * 0.45;
    controls.minDistance = 4;
    controls.maxDistance = 20;
    controlsRef.current = controls;

    let downPt = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      downPt = { x: e.clientX, y: e.clientY };
      if (modeRef.current !== 'place') return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointerVecRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerVecRef.current.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycasterRef.current.setFromCamera(pointerVecRef.current, camera);

      const activeMeshes = Array.from(meshMapRef.current.values()).filter((m) => m.visible);
      const hitItems = raycasterRef.current.intersectObjects(activeMeshes, true);
      if (hitItems.length > 0) {
        let cur: THREE.Object3D | null = hitItems[0].object;
        while (cur && !cur.userData.objectId) cur = cur.parent;
        if (cur?.userData.objectId) {
          const obj = objectsRef.current.find((o) => o.id === cur!.userData.objectId);
          if (obj && (obj.ownerId === currentUser.id || obj.ownerId === 'system-arena')) {
            // Start dragging this existing 3D/2D item across the floor!
            controls.enabled = false;
            setSelectedObjectId(obj.id);
            draggingExistingRef.current = {
              id: obj.id,
              moved: false,
              pos: [...obj.position],
            };
            setDropHint(`Dragging ${obj.emoji} ${obj.name} — release on any Drop Zone or grid spot`);
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (draggingExistingRef.current) {
        const dist = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
        if (dist > 4) draggingExistingRef.current.moved = true;
        const proj = projectClientToFloor(e.clientX, e.clientY);
        if (proj?.inside) {
          draggingExistingRef.current.pos = proj.pos;
          const group = meshMapRef.current.get(draggingExistingRef.current.id);
          if (group) {
            group.position.set(proj.pos[0], 0.35, proj.pos[2]);
          }
          reticle.position.set(proj.pos[0], 0.035, proj.pos[2]);
          reticle.visible = true;
          setDropHint(
            proj.zone
              ? `📍 Release to drop on ${proj.zone.emoji} ${proj.zone.label}`
              : `📍 Release to drop at grid (${proj.pos[0]}, ${proj.pos[2]})`
          );
        }
        return;
      }

      if (modeRef.current === 'place' && placingRef.current) {
        const proj = projectClientToFloor(e.clientX, e.clientY);
        if (proj?.inside) {
          reticle.position.set(proj.pos[0], 0.035, proj.pos[2]);
          reticle.visible = true;
          setDropHint(
            proj.zone
              ? `🎯 Target: ${proj.zone.emoji} ${proj.zone.label}`
              : `🎯 Grid (${proj.pos[0]}, ${proj.pos[2]}) — tap or drag item here`
          );
        } else {
          reticle.visible = false;
        }
      } else {
        reticle.visible = false;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (draggingExistingRef.current) {
        const dragInfo = draggingExistingRef.current;
        draggingExistingRef.current = null;
        controls.enabled = true;
        reticle.visible = false;
        const group = meshMapRef.current.get(dragInfo.id);
        if (group) group.position.y = 0;

        if (dragInfo.moved) {
          persistMovedObject(dragInfo.id, dragInfo.pos);
        }
        setDropHint('Drag any 3D or 2D item onto a glowing Drop Zone, or drag existing items to move');
        return;
      }

      const dist = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
      if (dist > 8) return; // Was an orbit drag, not a tap

      const rect = renderer.domElement.getBoundingClientRect();
      pointerVecRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerVecRef.current.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycasterRef.current.setFromCamera(pointerVecRef.current, camera);

      const activeMeshes = Array.from(meshMapRef.current.values()).filter((m) => m.visible);
      const hitItems = raycasterRef.current.intersectObjects(activeMeshes, true);

      if (hitItems.length > 0) {
        let cur: THREE.Object3D | null = hitItems[0].object;
        while (cur && !cur.userData.objectId) cur = cur.parent;
        if (cur?.userData.objectId) {
          const obj = objectsRef.current.find((o) => o.id === cur!.userData.objectId);
          if (obj) {
            if (modeRef.current === 'collect') {
              collectObject(obj);
            } else {
              setSelectedObjectId(obj.id);
              showToast(`Selected ${obj.name} — drag it on the floor or use Rotate / +Size`);
            }
            return;
          }
        }
      }

      if (modeRef.current === 'place' && placingRef.current) {
        const proj = projectClientToFloor(e.clientX, e.clientY);
        if (proj?.inside) {
          placeObjectAt(proj.pos, placingRef.current, proj.zone?.label);
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) frameId = window.setTimeout(poll, 5);
        else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function animate() {
      if (disposed) return;
      const t = clock.getElapsedTime();
      for (const [id, group] of meshMapRef.current.entries()) {
        if (group.visible) {
          if (draggingExistingRef.current?.id !== id) {
            group.position.y = Math.sin(t * 2 + group.position.x) * 0.06;
          }
          if (id === selectedIdRef.current) {
            group.rotation.y += 0.015;
          }
        }
      }
      controls.update();
      renderer.render(scene, camera);
      if (isSoftwareGl) afterDraw(animate);
      else frameId = requestAnimationFrame(animate);
    }
    animate();

    const ro = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = container.clientWidth || 640;
      const h = container.clientHeight || 480;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      meshMapRef.current.clear();
      sceneRef.current = null;
      rendererRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      reticleRef.current = null;
      renderer.dispose();
    };
  }, [resolvedTheme]);

  // Dragging a catalog 3D/2D item card directly from dock onto the 3D Arena
  function startCatalogCardDrag(e: React.PointerEvent, item: MapObjectCatalogItem) {
    setMode('place');
    setPlacingItem(item);
    const startX = e.clientX;
    const startY = e.clientY;
    let dragged = false;

    const onMove = (ev: PointerEvent) => {
      if (!dragged && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 8) return;
      dragged = true;
      const proj = projectClientToFloor(ev.clientX, ev.clientY);
      const overArena = Boolean(proj?.inside);
      if (reticleRef.current) {
        if (proj?.inside) {
          reticleRef.current.position.set(proj.pos[0], 0.035, proj.pos[2]);
          reticleRef.current.visible = true;
          setDropHint(
            proj.zone
              ? `📍 Release to drop ${item.emoji} at ${proj.zone.label}`
              : `📍 Release to drop ${item.emoji} at (${proj.pos[0]}, ${proj.pos[2]})`
          );
        } else {
          reticleRef.current.visible = false;
        }
      }
      setCatalogDrag({ item, x: ev.clientX, y: ev.clientY, overArena });
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (reticleRef.current) reticleRef.current.visible = false;
      setCatalogDrag(null);
      if (dragged) {
        const proj = projectClientToFloor(ev.clientX, ev.clientY);
        if (proj?.inside) {
          placeObjectAt(proj.pos, item, proj.zone?.label);
        }
      }
      setDropHint('Drag any 3D or 2D item onto a glowing Drop Zone, or drag existing items to move');
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  const uncollected = objects.filter((o) => !o.collectedBy);
  const selectedObj = objects.find((o) => o.id === selectedObjectId) || null;
  const filteredCatalog = catalog.filter((item) =>
    itemFilter === 'all' ? true : item.kind === itemFilter
  );

  return (
    <div className="fixed inset-0 z-50 bg-[var(--pm-bg)] flex flex-col">
      {/* Top Minimal Header with Distance Display (No backdrop-blur over WebGL) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--pm-border)] bg-[var(--pm-surface)]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base sm:text-lg font-bold truncate">
              {venue.name} · 3D &amp; 2D Arena
            </h3>
            {distanceLabel && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-pink-500/15 px-2 py-0.5 text-xs font-mono-num font-semibold text-pink-600 dark:text-pink-300">
                <MapPin className="h-3 w-3" />
                <span>
                  {distanceLabel} {isLiveLocation ? 'from you' : 'away'}
                </span>
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--pm-text-muted)] truncate">
            {venue.category} · {venue.address} · {uncollected.length} collectibles &amp; 4 Drop Zones active
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-xl bg-[var(--pm-surface-muted)] px-3 py-1.5 text-xs font-mono-num font-semibold">
            <KeyRound className="h-3.5 w-3.5 text-amber-500" />
            <span>{hasSessionKey ? 'Key Ready' : 'Find Key'}</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-xl bg-[var(--pm-surface-muted)] flex items-center justify-center cursor-pointer"
            aria-label="Close 3D World"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Unobstructed 3D Viewport */}
      <div className="relative flex-1 min-h-0 select-none">
        <div ref={mountRef} className="w-full h-full" />

        {/* Live Guidance Hint Banner (Shows WHERE to drag and drop) */}
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-10 max-w-[92vw] rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface)] px-3.5 py-1.5 text-[11px] sm:text-xs font-medium shadow-md text-center truncate">
          {dropHint}
        </div>

        {feedback && (
          <div className="absolute top-12 left-1/2 -translate-x-1/2 z-20 rounded-xl bg-[#160e24] text-white px-4 py-2 text-xs font-semibold shadow-lg border border-pink-500/40">
            {feedback}
          </div>
        )}

        {/* Floating Catalog Item Ghost during Drag-and-Drop */}
        {catalogDrag && (
          <div
            style={{ left: catalogDrag.x, top: catalogDrag.y }}
            className={`pointer-events-none fixed -translate-x-1/2 -translate-y-1/2 z-50 rounded-2xl px-3.5 py-2 text-xs font-bold shadow-2xl border flex items-center gap-2 ${
              catalogDrag.overArena
                ? 'bg-emerald-500 text-white border-white'
                : 'bg-[#160e24] text-white border-pink-500'
            }`}
          >
            <span className="text-base">{catalogDrag.item.emoji}</span>
            <span>{catalogDrag.overArena ? `Drop ${catalogDrag.item.name}` : catalogDrag.item.name}</span>
          </div>
        )}

        {/* Collapsible Bottom Control Dock (Zero Left/Right Panel Occlusion) */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-[95vw] max-w-4xl flex flex-col items-center">
          <button
            type="button"
            onClick={() => setDockCollapsed((c) => !c)}
            className="mb-1.5 inline-flex items-center gap-1 rounded-t-xl border border-[var(--pm-border)] bg-[var(--pm-surface)] px-3 py-1 text-[11px] font-semibold shadow cursor-pointer"
          >
            {dockCollapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span>{dockCollapsed ? 'Show Drag & Drop Dock' : 'Hide Controls'}</span>
          </button>

          {!dockCollapsed && (
            <div className="w-full rounded-2xl border border-[var(--pm-border)] bg-[var(--pm-surface)] p-3 shadow-xl space-y-2.5">
              {/* Top Row: Mode Switch + 3D/2D Filter + Selected Object Tools */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMode('place')}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                      mode === 'place'
                        ? 'bg-gradient-to-r from-pink-500 to-violet-600 text-white'
                        : 'bg-[var(--pm-surface-muted)]'
                    }`}
                  >
                    <Move className="h-3.5 w-3.5" />
                    <span>Drag &amp; Drop 3D/2D</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('collect')}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                      mode === 'collect'
                        ? 'bg-gradient-to-r from-pink-500 to-violet-600 text-white'
                        : 'bg-[var(--pm-surface-muted)]'
                    }`}
                  >
                    <Hand className="h-3.5 w-3.5" />
                    <span>Tap to Collect</span>
                  </button>

                  {mode === 'place' && (
                    <div className="flex items-center gap-1 rounded-xl bg-[var(--pm-surface-muted)] p-0.5 ml-1">
                      {[
                        { id: 'all' as const, label: 'All' },
                        { id: '3d' as const, label: '3D Items' },
                        { id: 'sticker' as const, label: '2D Stickers' },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setItemFilter(tab.id)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                            itemFilter === tab.id
                              ? 'bg-[var(--pm-surface)] text-pink-500 shadow-sm'
                              : 'text-[var(--pm-text-muted)]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {selectedObj && mode === 'place' && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateSelectedTransform(Math.PI / 4, 0)}
                      className="rounded-lg bg-[var(--pm-surface-muted)] px-2.5 py-1.5 text-xs font-medium cursor-pointer inline-flex items-center gap-1"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      <span>Rotate</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateSelectedTransform(0, 0.2)}
                      className="rounded-lg bg-[var(--pm-surface-muted)] px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      +Size
                    </button>
                    {selectedObj.ownerId === currentUser.id && (
                      <button
                        type="button"
                        onClick={deleteSelected}
                        className="rounded-lg bg-rose-500/15 text-rose-500 px-2.5 py-1.5 text-xs font-medium cursor-pointer inline-flex items-center gap-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {mode === 'collect' ? (
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                  {uncollected.length === 0 ? (
                    <span className="text-xs text-[var(--pm-text-muted)] py-1">
                      All treasures collected! Switch to Drag &amp; Drop 3D/2D to place new items.
                    </span>
                  ) : (
                    uncollected.map((obj) => (
                      <button
                        key={obj.id}
                        type="button"
                        onClick={() => collectObject(obj)}
                        className="shrink-0 inline-flex items-center gap-2 rounded-xl border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-3 py-2 text-xs font-semibold hover:border-pink-500 cursor-pointer"
                      >
                        <span>{obj.emoji}</span>
                        <span>{obj.name}</span>
                        <span className="font-mono-num text-pink-500">+{obj.points}</span>
                      </button>
                    ))
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Draggable 3D & 2D Item Cards */}
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                    {filteredCatalog.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onPointerDown={(e) => startCatalogCardDrag(e, item)}
                        onClick={() => setPlacingItem(item)}
                        className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold cursor-grab active:cursor-grabbing touch-none ${
                          placingItem?.id === item.id
                            ? 'border-pink-500 bg-pink-500/15 text-pink-600 dark:text-pink-300'
                            : 'border-[var(--pm-border)] bg-[var(--pm-surface-muted)]'
                        }`}
                      >
                        <span>{item.emoji}</span>
                        <span>{item.name}</span>
                        <span className="text-[10px] font-mono-num opacity-75">
                          {item.kind === '3d' ? '3D' : '2D'}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Quick One-Tap Drop Zone Targets (Shows exactly WHERE to drop) */}
                  {placingItem && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1 border-t border-[var(--pm-border)]">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--pm-text-muted)] shrink-0">
                        <Layers className="h-3.5 w-3.5 text-pink-500" />
                        <span>Quick Drop Zone:</span>
                      </span>
                      {DROP_ZONES.map((dz) => (
                        <button
                          key={dz.id}
                          type="button"
                          onClick={() => placeObjectAt(dz.pos, placingItem, dz.label)}
                          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-[var(--pm-border)] bg-[var(--pm-surface-muted)] px-2.5 py-1 text-[11px] font-semibold hover:border-pink-500 cursor-pointer"
                        >
                          <span>{dz.emoji}</span>
                          <span>{dz.shortLabel}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
