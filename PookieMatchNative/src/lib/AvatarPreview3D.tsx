import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { GLView } from 'expo-gl';
import * as THREE from 'three';
import { createExpoWebGLRenderer } from './threeRenderer';

export type Avatar3DConfig = {
  skinTone: string;
  hairStyle: string;
  hairColor: string;
  outfitColor: string;
  accessory: string;
  expression: string;
  pose: string;
};

type Props = {
  config: Avatar3DConfig;
  dark?: boolean;
  onExportReady?: (exportGlb: () => THREE.Group) => void;
};

export function buildAvatarGroup(config: Avatar3DConfig): {
  group: THREE.Group;
  parts: {
    head: THREE.Group;
    leftArm: THREE.Mesh;
    rightArm: THREE.Mesh;
    leftLeg: THREE.Mesh;
    rightLeg: THREE.Mesh;
  };
} {
  const group = new THREE.Group();
  group.name = 'PookieAvatar';

  const skinMat = new THREE.MeshStandardMaterial({ color: config.skinTone, roughness: 0.55, metalness: 0.05 });
  const outfitMat = new THREE.MeshStandardMaterial({ color: config.outfitColor, roughness: 0.65, metalness: 0.08 });
  const hairMat = new THREE.MeshStandardMaterial({ color: config.hairColor, roughness: 0.45, metalness: 0.12 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#1b1128', roughness: 0.3, metalness: 0.2 });
  const accentMat = new THREE.MeshStandardMaterial({ color: '#f472b6', roughness: 0.28, metalness: 0.45 });

  // Ground contact shadow
  const shadowPlane = new THREE.Mesh(
    new THREE.CircleGeometry(0.55, 24),
    new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.22, depthWrite: false })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.01;
  group.add(shadowPlane);

  // Legs
  const legGeo = new THREE.CapsuleGeometry(0.11, 0.32, 6, 12);
  const pantMat = new THREE.MeshStandardMaterial({ color: '#272038', roughness: 0.72, metalness: 0.05 });
  const leftLeg = new THREE.Mesh(legGeo, pantMat);
  leftLeg.position.set(-0.16, 0.28, 0);
  const rightLeg = new THREE.Mesh(legGeo, pantMat);
  rightLeg.position.set(0.16, 0.28, 0);
  group.add(leftLeg, rightLeg);

  // Shoes
  const shoeGeo = new THREE.BoxGeometry(0.18, 0.1, 0.28);
  const shoeMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, metalness: 0.1 });
  const leftShoe = new THREE.Mesh(shoeGeo, shoeMat);
  leftShoe.position.set(-0.16, 0.06, 0.04);
  const rightShoe = new THREE.Mesh(shoeGeo, shoeMat);
  rightShoe.position.set(0.16, 0.06, 0.04);
  group.add(leftShoe, rightShoe);

  // Torso
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.42, 8, 16), outfitMat);
  torso.position.y = 0.86;
  group.add(torso);

  // Collar accent
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.045, 8, 20), accentMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 1.16;
  group.add(collar);

  // Arms
  const armGeo = new THREE.CapsuleGeometry(0.085, 0.34, 6, 10);
  const leftArm = new THREE.Mesh(armGeo, outfitMat);
  leftArm.position.set(-0.38, 0.88, 0);
  leftArm.rotation.z = 0.18;
  const rightArm = new THREE.Mesh(armGeo, outfitMat);
  rightArm.position.set(0.38, 0.88, 0);
  rightArm.rotation.z = -0.18;
  group.add(leftArm, rightArm);

  // Head Group
  const head = new THREE.Group();
  head.position.y = 1.52;
  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 20), skinMat);
  head.add(cranium);

  // Eyes & Expression
  const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 12), darkMat);
  leftEye.position.set(-0.11, 0.03, 0.305);
  const rightEye = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 12), darkMat);
  rightEye.position.set(0.11, 0.03, 0.305);
  if (config.expression === 'wink') {
    rightEye.scale.set(1.2, 0.25, 1);
  }
  head.add(leftEye, rightEye);

  // Blush cheeks
  const blushMat = new THREE.MeshStandardMaterial({ color: '#fb7185', roughness: 0.7 });
  const cheekL = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), blushMat);
  cheekL.scale.set(1.2, 0.65, 0.4);
  cheekL.position.set(-0.19, -0.05, 0.27);
  const cheekR = cheekL.clone();
  cheekR.position.x = 0.19;
  head.add(cheekL, cheekR);

  // Smile arc
  const smileGeo = new THREE.TorusGeometry(0.07, 0.015, 8, 16, Math.PI);
  const smile = new THREE.Mesh(
    smileGeo,
    new THREE.MeshStandardMaterial({ color: '#9f1239', roughness: 0.4 })
  );
  smile.rotation.z = Math.PI;
  smile.position.set(0, -0.08, 0.31);
  head.add(smile);

  // Hair styles
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.365, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairMat
  );
  hairCap.rotation.x = -0.15;
  head.add(hairCap);

  if (config.hairStyle === 'wavy' || config.hairStyle === 'curly') {
    const backHair = new THREE.Mesh(new THREE.SphereGeometry(0.37, 18, 16), hairMat);
    backHair.scale.set(1.02, 1.18, 0.85);
    backHair.position.set(0, -0.08, -0.08);
    head.add(backHair);
  } else if (config.hairStyle === 'bun') {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 14), hairMat);
    bun.position.set(0, 0.38, -0.12);
    head.add(bun);
  } else if (config.hairStyle === 'spiky') {
    for (let i = -2; i <= 2; i += 1) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 8), hairMat);
      spike.position.set(i * 0.08, 0.37, 0.05);
      spike.rotation.z = -i * 0.2;
      head.add(spike);
    }
  } else if (config.hairStyle === 'bob') {
    const bobL = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.22, 6, 8), hairMat);
    bobL.position.set(-0.3, -0.1, 0);
    const bobR = bobL.clone();
    bobR.position.x = 0.3;
    head.add(bobL, bobR);
  }

  // Accessories
  if (config.accessory === 'glasses') {
    const frameMat = new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.2, metalness: 0.85 });
    const lensL = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.012, 8, 20), frameMat);
    lensL.position.set(-0.11, 0.03, 0.335);
    const lensR = lensL.clone();
    lensR.position.x = 0.11;
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.014, 0.014), frameMat);
    bridge.position.set(0, 0.04, 0.335);
    head.add(lensL, lensR, bridge);
  } else if (config.accessory === 'headphones') {
    const bandMat = new THREE.MeshStandardMaterial({ color: '#ec4899', roughness: 0.25, metalness: 0.6 });
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.025, 8, 24, Math.PI), bandMat);
    band.position.y = 0.04;
    const cupL = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 16), bandMat);
    cupL.rotation.z = Math.PI / 2;
    cupL.position.set(-0.37, 0.02, 0);
    const cupR = cupL.clone();
    cupR.position.x = 0.37;
    head.add(band, cupL, cupR);
  } else if (config.accessory === 'crown') {
    const goldMat = new THREE.MeshStandardMaterial({ color: '#fbbf24', roughness: 0.18, metalness: 0.9 });
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.15, 0.14, 6), goldMat);
    crown.position.set(0, 0.38, 0.02);
    head.add(crown);
  } else if (config.accessory === 'cap') {
    const capMat = new THREE.MeshStandardMaterial({ color: '#8b5cf6', roughness: 0.55 });
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.375, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.45),
      capMat
    );
    dome.position.y = 0.04;
    const brim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 0.03, 18, 1, false, -Math.PI * 0.45, Math.PI * 0.9),
      capMat
    );
    brim.position.set(0, 0.1, 0.2);
    head.add(dome, brim);
  } else if (config.accessory === 'flower') {
    const petalMat = new THREE.MeshStandardMaterial({ color: '#fb7185', roughness: 0.4 });
    const flower = new THREE.Mesh(new THREE.TorusKnotGeometry(0.06, 0.025, 32, 6, 2, 5), petalMat);
    flower.position.set(0.29, 0.22, 0.12);
    head.add(flower);
  }

  group.add(head);
  return { group, parts: { head, leftArm, rightArm, leftLeg, rightLeg } };
}

export function AvatarPreview3D({ config, dark = false, onExportReady }: Props) {
  const [glError, setGlError] = useState<string | null>(null);
  const yaw = useRef(0);
  const previousDragX = useRef(0);
  const frame = useRef<number | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const disposed = useRef(false);
  const configRef = useRef(config);
  configRef.current = config;

  useEffect(() => {
    if (onExportReady) {
      onExportReady(() => buildAvatarGroup(configRef.current).group);
    }
  }, [config, onExportReady]);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 5,
        onPanResponderGrant: () => {
          previousDragX.current = 0;
        },
        onPanResponderMove: (_e, g) => {
          yaw.current += (g.dx - previousDragX.current) * 0.014;
          previousDragX.current = g.dx;
        },
      }),
    []
  );

  useEffect(
    () => () => {
      disposed.current = true;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      rendererRef.current?.dispose();
      rendererRef.current = null;
    },
    []
  );

  const configKey = JSON.stringify(config) + (dark ? ':d' : ':l');

  useEffect(() => {
    setGlError(null);
  }, [configKey]);

  function createScene(gl: any) {
    disposed.current = false;
    try {
      const width = Math.max(1, Number(gl?.drawingBufferWidth) || 300);
      const height = Math.max(1, Number(gl?.drawingBufferHeight) || 300);
      const renderer = createExpoWebGLRenderer(gl);
      renderer.setClearColor(dark ? 0x160e24 : 0xf7f1fc, 1);
      rendererRef.current = renderer;

      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xfff5fb, 0x4c1d95, 1.35));
      const key = new THREE.DirectionalLight(0xfff8eb, 1.6);
      key.position.set(2.8, 4.2, 3.2);
      const rim = new THREE.DirectionalLight(0xec4899, 0.85);
      rim.position.set(-2.5, 2.2, -2.8);
      scene.add(key, rim);

      const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
      camera.position.set(0, 1.15, 3.3);
      camera.lookAt(0, 0.95, 0);

      const pedestal = new THREE.Mesh(
        new THREE.CylinderGeometry(0.85, 0.95, 0.12, 32),
        new THREE.MeshStandardMaterial({
          color: dark ? '#2c1c45' : '#eadcf8',
          roughness: 0.35,
          metalness: 0.2,
        })
      );
      pedestal.position.y = -0.06;
      scene.add(pedestal);

      const built = buildAvatarGroup(configRef.current);
      scene.add(built.group);

      if (onExportReady) {
        onExportReady(() => built.group);
      }

      const startTime = Date.now();
      const render = () => {
        if (disposed.current) return;
        try {
          const t = (Date.now() - startTime) / 1000;
          const pose = configRef.current.pose;
          const { head, leftArm, rightArm, leftLeg, rightLeg } = built.parts;

          built.group.position.y = 0;
          head.rotation.set(0, 0, 0);
          leftLeg.rotation.x = 0;
          rightLeg.rotation.x = 0;

          if (pose === 'walk') {
            leftLeg.rotation.x = Math.sin(t * 5) * 0.45;
            rightLeg.rotation.x = -Math.sin(t * 5) * 0.45;
            leftArm.rotation.x = -Math.sin(t * 5) * 0.35;
            rightArm.rotation.x = Math.sin(t * 5) * 0.35;
            built.group.position.y = Math.abs(Math.sin(t * 5)) * 0.05;
            built.group.rotation.y = yaw.current;
          } else if (pose === 'dance') {
            built.group.rotation.y = yaw.current + Math.sin(t * 3) * 0.4;
            leftArm.rotation.z = 0.6 + Math.sin(t * 6) * 0.4;
            rightArm.rotation.z = -0.6 - Math.cos(t * 6) * 0.4;
            built.group.position.y = Math.abs(Math.sin(t * 6)) * 0.09;
          } else if (pose === 'celebrate') {
            built.group.rotation.y = yaw.current;
            leftArm.rotation.z = 2.4;
            rightArm.rotation.z = -2.4;
            built.group.position.y = Math.abs(Math.sin(t * 7)) * 0.14;
          } else if (pose === 'sit') {
            built.group.rotation.y = yaw.current;
            built.group.position.y = -0.18;
            leftLeg.rotation.x = -1.2;
            rightLeg.rotation.x = -1.2;
          } else if (pose === 'sleep') {
            built.group.rotation.y = yaw.current;
            head.rotation.x = 0.35;
            head.rotation.z = Math.sin(t * 1.4) * 0.08;
          } else {
            built.group.rotation.y = yaw.current + Math.sin(t * 0.8) * 0.15;
            leftArm.rotation.z = 0.18 + Math.sin(t * 1.6) * 0.04;
            rightArm.rotation.z = -0.18 - Math.sin(t * 1.6) * 0.04;
          }

          renderer.render(scene, camera);
          gl.endFrameEXP();
          frame.current = requestAnimationFrame(render);
        } catch (err: any) {
          disposed.current = true;
          setGlError(err?.message || '3D frame error');
        }
      };
      render();
    } catch (err: any) {
      disposed.current = true;
      setGlError(err?.message || '3D preview unavailable on this device');
    }
  }

  if (glError) {
    return (
      <View
        style={[
          s.fallbackWrap,
          { backgroundColor: dark ? '#160e24' : '#f7f1fc' },
        ]}
      >
        <View style={[s.avatarFigure, { backgroundColor: config.outfitColor }]}>
          <View style={[s.avatarHead, { backgroundColor: config.skinTone }]}>
            <View style={[s.avatarHair, { backgroundColor: config.hairColor }]} />
          </View>
        </View>
        <Text style={[s.fallbackTitle, { color: dark ? '#f8f5ff' : '#1b1128' }]}>
          Avatar Preview ({config.pose} · {config.expression})
        </Text>
        <Text style={[s.fallbackSub, { color: dark ? '#b5a6cc' : '#65557a' }]}>
          {glError}
        </Text>
      </View>
    );
  }

  return (
    <View {...responder.panHandlers} style={s.wrap} key={configKey}>
      <GLView style={s.gl} onContextCreate={createScene} />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { height: 300, width: '100%', overflow: 'hidden', borderRadius: 18 },
  gl: { height: '100%', width: '100%' },
  fallbackWrap: {
    height: 300,
    width: '100%',
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 16,
  },
  avatarFigure: {
    width: 84,
    height: 112,
    borderRadius: 28,
    alignItems: 'center',
    paddingTop: 14,
  },
  avatarHead: {
    width: 48,
    height: 48,
    borderRadius: 24,
    overflow: 'hidden',
    alignItems: 'center',
  },
  avatarHair: {
    width: 52,
    height: 18,
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
  },
  fallbackTitle: { fontSize: 13, fontWeight: '700' },
  fallbackSub: { fontSize: 11, textAlign: 'center' },
});
