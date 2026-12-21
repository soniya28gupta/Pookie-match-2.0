import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GLView } from 'expo-gl';
import './hermesPolyfills';
import * as THREE from 'three';
import { api } from './api';
import { playTone } from './feedback';
import { createExpoWebGLRenderer } from './threeRenderer';

type Venue = {
  id: string;
  name: string;
  address?: string;
  category?: string;
  distanceKm?: number;
};

type VenueObject3D = {
  id: string;
  catalogId: string;
  name: string;
  emoji: string;
  modelType: string;
  color: string;
  points: number;
  requiresKey?: boolean;
  collectedBy?: string | null;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
  version?: number;
};

type CatalogItem = {
  id: string;
  name: string;
  emoji: string;
  modelType: string;
  color: string;
  points?: number;
};

type Props = {
  venue: Venue;
  user: any;
  catalog: CatalogItem[];
  dark?: boolean;
  event?: any;
  onUserUpdated: (user: any) => void;
  onClose: () => void;
};

const DROP_ZONES: Array<{
  id: string;
  shortLabel: string;
  emoji: string;
  color: string;
  pos: [number, number, number];
}> = [
  { id: 'zone-table', shortLabel: 'Table Drop', emoji: '☕', color: '#ec4899', pos: [-3.8, 0, -2.5] },
  { id: 'zone-center', shortLabel: 'Center Stage', emoji: '✨', color: '#f59e0b', pos: [0, 0, 0] },
  { id: 'zone-lounge', shortLabel: 'Lounge Corner', emoji: '🛋️', color: '#8b5cf6', pos: [3.8, 0, -2.5] },
  { id: 'zone-entrance', shortLabel: 'Entrance Mat', emoji: '💖', color: '#10b981', pos: [0, 0, 4.0] },
];

const pink = '#ec4899';
const purple = '#8b5cf6';

function buildCollectibleMesh(obj: VenueObject3D, isSelected: boolean): THREE.Group {
  const g = new THREE.Group();
  const primaryMat = new THREE.MeshStandardMaterial({
    color: obj.color || '#ec4899',
    roughness: 0.25,
    metalness: 0.55,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: '#fbbf24',
    roughness: 0.2,
    metalness: 0.85,
  });

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(isSelected ? 0.56 : 0.48, isSelected ? 0.78 : 0.62, 24),
    new THREE.MeshBasicMaterial({
      color: isSelected ? '#ffffff' : obj.collectedBy ? '#64748b' : obj.color || '#ec4899',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: obj.collectedBy ? 0.15 : isSelected ? 0.92 : 0.65,
    })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  g.add(ring);

  if (obj.modelType === 'chest') {
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.52, 0.64),
      new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.65 })
    );
    base.position.y = 0.28;
    const lid = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.32, 0.9, 14, 1, false, 0, Math.PI),
      new THREE.MeshStandardMaterial({ color: '#b45309', roughness: 0.5 })
    );
    lid.rotation.z = Math.PI / 2;
    lid.position.y = 0.54;
    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.68), goldMat);
    clasp.position.y = 0.52;
    g.add(base, lid, clasp);
  } else if (obj.modelType === 'key') {
    const bow = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.055, 10, 20), goldMat);
    bow.position.set(0, 0.68, 0);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.52, 12), goldMat);
    shaft.position.set(0, 0.35, 0);
    const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.06), goldMat);
    tooth.position.set(0.08, 0.16, 0);
    g.add(bow, shaft, tooth);
  } else if (obj.modelType === 'heart_gem') {
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.38, 1),
      new THREE.MeshStandardMaterial({ color: '#ec4899', roughness: 0.15, metalness: 0.35 })
    );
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
    const bow = new THREE.Mesh(new THREE.TorusKnotGeometry(0.14, 0.04, 24, 6), goldMat);
    bow.position.y = 0.66;
    g.add(box, ribbon1, ribbon2, bow);
  } else if (obj.modelType === 'mascot') {
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 12), primaryMat);
    body.position.y = 0.32;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), primaryMat);
    head.position.y = 0.72;
    const earL = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), goldMat);
    earL.position.set(-0.18, 0.92, 0);
    const earR = earL.clone();
    earR.position.x = 0.18;
    g.add(body, head, earL, earR);
  } else if (obj.modelType === 'sticker') {
    const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.12, 16), goldMat);
    stand.position.y = 0.08;
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.84, 0.08), primaryMat);
    plaque.position.y = 0.58;
    g.add(stand, plaque);
  } else {
    const star = new THREE.Mesh(new THREE.IcosahedronGeometry(0.36, 0), goldMat);
    star.position.y = 0.56;
    g.add(star);
  }

  const pos = Array.isArray(obj.position) ? obj.position : [0, 0, 0];
  const rot = Array.isArray(obj.rotation) ? obj.rotation : [0, 0, 0];
  g.position.set(pos[0] || 0, pos[1] || 0, pos[2] || 0);
  g.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  g.scale.setScalar(obj.scale || 1);
  if (obj.collectedBy) g.visible = false;
  return g;
}

export function VenueWorld3DNative({
  venue,
  user,
  catalog,
  dark = false,
  event,
  onUserUpdated,
  onClose,
}: Props) {
  const [objects, setObjects] = useState<VenueObject3D[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<'collect' | 'place'>('collect');
  const [itemFilter, setItemFilter] = useState<'all' | '3d' | 'sticker'>('all');
  const [placingItem, setPlacingItem] = useState<CatalogItem | null>(
    () => catalog[2] || catalog[0] || null
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const [glError, setGlError] = useState<string | null>(null);
  const [hasKey, setHasKey] = useState(() =>
    Array.isArray(user?.treasureInventory)
      ? user.treasureInventory.some((i: any) => i.catalogId === 'cat-key')
      : false
  );

  const yaw = useRef(0.5);
  const pitch = useRef(0.62);
  const zoomDist = useRef(12.5);
  const prevDrag = useRef({ dx: 0, dy: 0 });

  const sceneRef = useRef<THREE.Scene | null>(null);
  const meshGroupRef = useRef<THREE.Group | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const frameRef = useRef<number | null>(null);
  const disposed = useRef(false);

  const objectsRef = useRef<VenueObject3D[]>([]);
  objectsRef.current = objects;
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 3 || Math.abs(g.dy) > 3,
        onPanResponderGrant: () => {
          prevDrag.current = { dx: 0, dy: 0 };
        },
        onPanResponderMove: (_e, g) => {
          yaw.current -= (g.dx - prevDrag.current.dx) * 0.01;
          pitch.current = Math.max(
            0.25,
            Math.min(1.25, pitch.current + (g.dy - prevDrag.current.dy) * 0.006)
          );
          prevDrag.current = { dx: g.dx, dy: g.dy };
        },
      }),
    []
  );

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 3200);
  }

  useEffect(() => {
    setLoading(true);
    api<{ objects: VenueObject3D[] }>(`/api/map/venues/${encodeURIComponent(venue.id)}/scene`)
      .then((res) => {
        const list = Array.isArray(res.objects) ? res.objects : [];
        setObjects(list);
        if (list[0]) setSelectedId(list[0].id);
      })
      .catch((e: any) => setError(e?.message || 'Could not load 3D scene.'))
      .finally(() => setLoading(false));
  }, [venue.id]);

  useEffect(() => {
    if (!placingItem && catalog.length) {
      setPlacingItem(catalog[2] || catalog[0]);
    }
  }, [catalog, placingItem]);

  // Live WS sync for this venue
  useEffect(() => {
    if (!event || event.payload?.venueId !== venue.id) return;
    const { event: name, payload } = event;
    if (name === 'venue:object_placed' && payload.object) {
      setObjects((prev) =>
        prev.some((o) => o.id === payload.object.id) ? prev : [...prev, payload.object]
      );
    } else if (name === 'venue:object_updated' && payload.object) {
      setObjects((prev) => prev.map((o) => (o.id === payload.object.id ? payload.object : o)));
    } else if (name === 'venue:object_deleted') {
      setObjects((prev) => prev.filter((o) => o.id !== payload.objectId));
    } else if (name === 'venue:object_collected') {
      setObjects((prev) =>
        prev.map((o) =>
          o.id === payload.objectId ? { ...o, collectedBy: String(payload.collectedBy) } : o
        )
      );
    }
  }, [event, venue.id]);

  // Rebuild 3D meshes whenever objects or selectedId changes
  useEffect(() => {
    const container = meshGroupRef.current;
    if (!container) return;
    while (container.children.length > 0) {
      container.remove(container.children[0]);
    }
    for (const obj of objects) {
      container.add(buildCollectibleMesh(obj, obj.id === selectedId));
    }
  }, [objects, selectedId]);

  useEffect(
    () => () => {
      disposed.current = true;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      rendererRef.current?.dispose();
      rendererRef.current = null;
    },
    []
  );

  function createArenaScene(gl: any) {
    disposed.current = false;
    try {
      const width = Math.max(1, Number(gl?.drawingBufferWidth) || 300);
      const height = Math.max(1, Number(gl?.drawingBufferHeight) || 260);
      const renderer = createExpoWebGLRenderer(gl);
      renderer.setClearColor(dark ? 0x0c0714 : 0xf5effa, 1);
      rendererRef.current = renderer;

      const scene = new THREE.Scene();
      sceneRef.current = scene;

      scene.add(new THREE.HemisphereLight(0xfff5fb, 0x4c1d95, 1.25));
      const keyLight = new THREE.DirectionalLight(0xfff8eb, 1.5);
      keyLight.position.set(5, 9, 6);
      const rimLight = new THREE.DirectionalLight(0xec4899, 0.9);
      rimLight.position.set(-6, 4, -5);
      scene.add(keyLight, rimLight);

      const camera = new THREE.PerspectiveCamera(46, width / height, 0.1, 80);

      // Circular Venue Floor
      const floor = new THREE.Mesh(
        new THREE.CircleGeometry(9.5, 48),
        new THREE.MeshStandardMaterial({
          color: dark ? '#1b1128' : '#efe7f7',
          roughness: 0.78,
          metalness: 0.08,
        })
      );
      floor.rotation.x = -Math.PI / 2;
      scene.add(floor);

      const borderRing = new THREE.Mesh(
        new THREE.RingGeometry(9.3, 9.6, 48),
        new THREE.MeshBasicMaterial({ color: '#ec4899', side: THREE.DoubleSide })
      );
      borderRing.rotation.x = -Math.PI / 2;
      borderRing.position.y = 0.01;
      scene.add(borderRing);

      // 4 Glowing Drop Zone Pads
      for (const dz of DROP_ZONES) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.1, 1.28, 32),
          new THREE.MeshBasicMaterial({
            color: dz.color,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.85,
          })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(dz.pos[0], 0.018, dz.pos[2]);

        const pad = new THREE.Mesh(
          new THREE.CircleGeometry(1.08, 32),
          new THREE.MeshBasicMaterial({
            color: dz.color,
            transparent: true,
            opacity: 0.16,
          })
        );
        pad.rotation.x = -Math.PI / 2;
        pad.position.set(dz.pos[0], 0.015, dz.pos[2]);
        scene.add(pad, ring);
      }

      const objectsGroup = new THREE.Group();
      meshGroupRef.current = objectsGroup;
      scene.add(objectsGroup);

      for (const obj of objectsRef.current) {
        objectsGroup.add(buildCollectibleMesh(obj, obj.id === selectedIdRef.current));
      }

      const start = Date.now();
      const animate = () => {
        if (disposed.current) return;
        try {
          const t = (Date.now() - start) / 1000;

          const d = zoomDist.current;
          camera.position.set(
            Math.sin(yaw.current) * Math.cos(pitch.current) * d,
            Math.sin(pitch.current) * d,
            Math.cos(yaw.current) * Math.cos(pitch.current) * d
          );
          camera.lookAt(0, 0.5, 0);

          objectsGroup.children.forEach((child, idx) => {
            child.position.y = Math.sin(t * 2.2 + idx) * 0.08;
            child.rotation.y += 0.012;
          });

          renderer.render(scene, camera);
          gl.endFrameEXP();
          frameRef.current = requestAnimationFrame(animate);
        } catch (err: any) {
          disposed.current = true;
          setGlError(err?.message || '3D arena frame error');
        }
      };
      animate();
    } catch (err: any) {
      disposed.current = true;
      setGlError(err?.message || '3D arena unavailable on this device');
    }
  }

  async function collectObject(obj: VenueObject3D) {
    if (busy || obj.collectedBy) return;
    setBusy(true);
    setError('');
    try {
      const res: any = await api(
        `/api/map/venues/${encodeURIComponent(venue.id)}/collect/${encodeURIComponent(obj.id)}`,
        {
          method: 'POST',
          body: JSON.stringify({ venueName: venue.name, hasArenaKey: hasKey }),
        }
      );
      if (obj.catalogId === 'cat-key') {
        setHasKey(true);
        playTone('unlock');
      } else {
        playTone(obj.requiresKey ? 'unlock' : 'collect');
      }
      setObjects((prev) =>
        prev.map((o) => (o.id === obj.id ? res.object || { ...o, collectedBy: user.id } : o))
      );
      onUserUpdated({
        ...user,
        points: res.points ?? user.points,
        badges: res.badges || user.badges,
        treasureInventory: res.treasureInventory || user.treasureInventory,
      });
      showToast(`Collected ${obj.name}! +${res.pointsAwarded ?? obj.points} pts`);
    } catch (e: any) {
      setError(e?.message || 'Unable to collect item');
    } finally {
      setBusy(false);
    }
  }

  async function placeAtZone(dz: (typeof DROP_ZONES)[number]) {
    if (busy || !placingItem) return;
    setBusy(true);
    setError('');
    try {
      const res: any = await api(`/api/map/venues/${encodeURIComponent(venue.id)}/objects`, {
        method: 'POST',
        body: JSON.stringify({
          catalogId: placingItem.id,
          position: dz.pos,
          rotation: [0, 0, 0],
          scale: 1,
        }),
      });
      playTone('collect');
      if (res?.object) {
        setObjects((prev) =>
          prev.some((o) => o.id === res.object.id) ? prev : [...prev, res.object]
        );
        setSelectedId(res.object.id);
      }
      showToast(`Placed ${placingItem.emoji} ${placingItem.name} at ${dz.shortLabel}!`);
    } catch (e: any) {
      setError(e?.message || 'Could not place object');
    } finally {
      setBusy(false);
    }
  }

  async function transformSelected(deltaRotY = 0, deltaScale = 0) {
    const obj = objects.find((o) => o.id === selectedId);
    if (!obj || busy) return;
    setBusy(true);
    try {
      const res: any = await api(
        `/api/map/venues/${encodeURIComponent(venue.id)}/objects/${encodeURIComponent(obj.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            position: obj.position,
            rotation: [obj.rotation[0], (obj.rotation[1] || 0) + deltaRotY, obj.rotation[2]],
            scale: Math.max(0.6, Math.min(2.2, (obj.scale || 1) + deltaScale)),
            expectedVersion: obj.version,
          }),
        }
      );
      playTone('click');
      if (res?.object) {
        setObjects((prev) => prev.map((o) => (o.id === obj.id ? res.object : o)));
      }
    } catch (e: any) {
      setError(e?.message || 'Transform update failed');
    } finally {
      setBusy(false);
    }
  }

  async function deleteSelected() {
    if (!selectedId || busy) return;
    setBusy(true);
    try {
      await api(
        `/api/map/venues/${encodeURIComponent(venue.id)}/objects/${encodeURIComponent(selectedId)}`,
        { method: 'DELETE' }
      );
      setObjects((prev) => prev.filter((o) => o.id !== selectedId));
      setSelectedId(null);
      showToast('Removed placed item.');
    } catch (e: any) {
      setError(e?.message || 'Only the creator can delete this item.');
    } finally {
      setBusy(false);
    }
  }

  const filteredCatalog = catalog.filter((item) => {
    if (itemFilter === 'all') return true;
    if (itemFilter === 'sticker') return item.modelType === 'sticker';
    return item.modelType !== 'sticker';
  });

  const selectedObj = objects.find((o) => o.id === selectedId) || null;

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[s.root, dark && s.darkRoot]}>
        {/* Header */}
        <View style={[s.header, dark && s.darkHeader]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.title, dark && s.darkText]} numberOfLines={1}>
              {venue.name} · 3D World
            </Text>
            <Text style={[s.sub, dark && s.darkMuted]}>
              Drag to orbit 3D arena · Collect treasures or drop 3D props
            </Text>
          </View>
          <Pressable onPress={onClose} style={[s.closeBtn, dark && s.darkCard]}>
            <Ionicons name="close" size={20} color={dark ? '#f8f5ff' : '#1b1128'} />
          </Pressable>
        </View>

        {/* 3D Canvas */}
        <View {...panResponder.panHandlers} style={s.arenaWrap}>
          {glError ? (
            <View style={[s.gl, { alignItems: 'center', justifyContent: 'center', padding: 16 }]}>
              <Text style={[{ fontWeight: '700', fontSize: 13 }, dark && s.darkText]}>
                {venue.name} · Interactive Collectible Mode
              </Text>
              <Text style={[{ fontSize: 11, marginTop: 4, textAlign: 'center' }, dark ? s.darkMuted : { color: '#65557a' }]}>
                {glError}
              </Text>
            </View>
          ) : (
            <GLView style={s.gl} onContextCreate={createArenaScene} />
          )}
          <View style={s.zoomStack}>
            <Pressable
              onPress={() => {
                zoomDist.current = Math.max(6.5, zoomDist.current - 1.5);
              }}
              style={s.zoomBtn}
            >
              <Text style={s.zoomText}>+</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                zoomDist.current = Math.min(20, zoomDist.current + 1.5);
              }}
              style={s.zoomBtn}
            >
              <Text style={s.zoomText}>−</Text>
            </Pressable>
          </View>
        </View>

        {!!toast && (
          <View style={s.toastBar}>
            <Ionicons name="sparkles" size={14} color="#fff" />
            <Text style={s.toastText}>{toast}</Text>
          </View>
        )}
        {!!error && <Text style={s.errorText}>{error}</Text>}

        {/* Mode Switcher */}
        <View style={[s.modeRow, dark && s.darkHeader]}>
          <Pressable
            onPress={() => setMode('collect')}
            style={[s.modeTab, mode === 'collect' && s.modeTabOn]}
          >
            <Text style={[s.modeText, dark && s.darkMuted, mode === 'collect' && s.white]}>
              ✨ Collect ({objects.filter((o) => !o.collectedBy).length})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setMode('place')}
            style={[s.modeTab, mode === 'place' && s.modeTabOn]}
          >
            <Text style={[s.modeText, dark && s.darkMuted, mode === 'place' && s.white]}>
              🎁 Place 3D Items
            </Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={s.controls}>
          {loading ? (
            <ActivityIndicator color={pink} style={{ marginTop: 20 }} />
          ) : mode === 'collect' ? (
            <>
              {objects.map((obj) => (
                <Pressable
                  key={obj.id}
                  onPress={() => setSelectedId(obj.id)}
                  style={[
                    s.itemRow,
                    dark && s.darkCard,
                    selectedId === obj.id && s.itemSelected,
                  ]}
                >
                  <Text style={s.itemEmoji}>{obj.emoji || '✨'}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.itemName, dark && s.darkText]}>{obj.name}</Text>
                    <Text style={[s.itemSub, dark && s.darkMuted]}>
                      {obj.points} pts{obj.requiresKey ? ' · Key required' : ''}
                      {obj.collectedBy ? ' · Collected' : ''}
                    </Text>
                  </View>
                  <Pressable
                    disabled={Boolean(obj.collectedBy) || busy}
                    onPress={() => void collectObject(obj)}
                    style={[s.collectBtn, Boolean(obj.collectedBy) && { opacity: 0.45 }]}
                  >
                    <Text style={s.collectBtnText}>
                      {obj.collectedBy ? 'Found' : 'Collect'}
                    </Text>
                  </Pressable>
                </Pressable>
              ))}
              {!objects.length && (
                <Text style={[s.sub, dark && s.darkMuted, { textAlign: 'center', marginTop: 12 }]}>
                  No objects in this venue yet. Switch to Place 3D Items to drop one!
                </Text>
              )}

              {selectedObj && !selectedObj.collectedBy && (
                <View style={[s.transformRow, dark && s.darkCard]}>
                  <Pressable onPress={() => void transformSelected(0.7, 0)} style={s.tBtn}>
                    <Ionicons name="refresh" size={14} color={purple} />
                    <Text style={s.tBtnText}>Rotate</Text>
                  </Pressable>
                  <Pressable onPress={() => void transformSelected(0, 0.2)} style={s.tBtn}>
                    <Text style={s.tBtnText}>Scale +</Text>
                  </Pressable>
                  <Pressable onPress={() => void transformSelected(0, -0.2)} style={s.tBtn}>
                    <Text style={s.tBtnText}>Scale −</Text>
                  </Pressable>
                  <Pressable onPress={() => void deleteSelected()} style={s.tBtn}>
                    <Ionicons name="trash-outline" size={14} color="#f43f5e" />
                  </Pressable>
                </View>
              )}
            </>
          ) : (
            <>
              <View style={s.filterRow}>
                {(['all', '3d', 'sticker'] as const).map((f) => (
                  <Pressable
                    key={f}
                    onPress={() => setItemFilter(f)}
                    style={[s.filterChip, dark && s.darkCard, itemFilter === f && s.filterChipOn]}
                  >
                    <Text
                      style={[
                        s.filterText,
                        dark && s.darkMuted,
                        itemFilter === f && s.white,
                      ]}
                    >
                      {f === 'all' ? 'All Items' : f === '3d' ? '3D Props' : 'Stickers'}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={s.catalogStrip}
              >
                {filteredCatalog.map((item) => {
                  const active = placingItem?.id === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => setPlacingItem(item)}
                      style={[
                        s.catalogCard,
                        dark && s.darkCard,
                        active && s.itemSelected,
                      ]}
                    >
                      <Text style={{ fontSize: 24 }}>{item.emoji}</Text>
                      <Text style={[s.catalogName, dark && s.darkText]} numberOfLines={1}>
                        {item.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <Text style={[s.sub, dark && s.darkMuted, { marginTop: 10, fontWeight: '700' }]}>
                Tap a Drop Zone to place {placingItem?.emoji} {placingItem?.name || 'item'} in 3D:
              </Text>
              <View style={s.zonesGrid}>
                {DROP_ZONES.map((dz) => (
                  <Pressable
                    key={dz.id}
                    disabled={busy || !placingItem}
                    onPress={() => void placeAtZone(dz)}
                    style={[s.zoneBtn, dark && s.darkCard, { borderColor: dz.color }]}
                  >
                    <Text style={{ fontSize: 18 }}>{dz.emoji}</Text>
                    <Text style={[s.zoneLabel, dark && s.darkText]}>{dz.shortLabel}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fdfaff' },
  darkRoot: { backgroundColor: '#0c0714' },
  darkHeader: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.24)' },
  darkCard: { backgroundColor: '#160e24', borderColor: 'rgba(236,72,153,0.24)' },
  darkText: { color: '#f8f5ff' },
  darkMuted: { color: '#b5a6cc' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 46,
    paddingBottom: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderColor: 'rgba(147,51,234,0.14)',
  },
  title: { fontSize: 18, fontWeight: '800', color: '#1b1128' },
  sub: { fontSize: 12, color: '#65557a', marginTop: 2 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#f7f1fc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  arenaWrap: { height: 270, width: '100%', position: 'relative' },
  gl: { flex: 1 },
  zoomStack: { position: 'absolute', right: 12, top: 12, gap: 6 },
  zoomBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  zoomText: { fontSize: 20, fontWeight: '800', color: '#1b1128' },
  toastBar: {
    backgroundColor: pink,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toastText: { color: '#fff', fontWeight: '700', fontSize: 12.5 },
  errorText: { color: '#dc2626', fontSize: 12, paddingHorizontal: 16, paddingTop: 6 },
  modeRow: {
    flexDirection: 'row',
    padding: 8,
    gap: 8,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderColor: 'rgba(147,51,234,0.14)',
  },
  modeTab: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: '#f7f1fc',
  },
  modeTabOn: { backgroundColor: pink },
  modeText: { fontSize: 12.5, fontWeight: '700', color: '#65557a' },
  white: { color: '#fff' },
  controls: { padding: 14, paddingBottom: 32, gap: 8 },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: 'rgba(147,51,234,0.14)',
    borderRadius: 16,
    padding: 12,
  },
  itemSelected: { borderColor: pink, borderWidth: 1.5 },
  itemEmoji: { fontSize: 26 },
  itemName: { fontSize: 14, fontWeight: '700', color: '#1b1128' },
  itemSub: { fontSize: 12, color: '#65557a', marginTop: 2 },
  collectBtn: {
    backgroundColor: pink,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  collectBtnText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  transformRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(147,51,234,0.14)',
    padding: 10,
    marginTop: 4,
  },
  tBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, padding: 6 },
  tBtnText: { color: purple, fontWeight: '700', fontSize: 12 },
  filterRow: { flexDirection: 'row', gap: 8 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(147,51,234,0.14)',
    backgroundColor: '#fff',
  },
  filterChipOn: { backgroundColor: purple, borderColor: purple },
  filterText: { fontSize: 12, fontWeight: '700', color: '#65557a' },
  catalogStrip: { gap: 8, paddingVertical: 8 },
  catalogCard: {
    width: 96,
    alignItems: 'center',
    gap: 5,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(147,51,234,0.14)',
    backgroundColor: '#fff',
  },
  catalogName: { fontSize: 11, fontWeight: '700', color: '#1b1128' },
  zonesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  zoneBtn: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1.5,
    backgroundColor: '#fff',
  },
  zoneLabel: { fontSize: 12.5, fontWeight: '700', color: '#1b1128' },
});
