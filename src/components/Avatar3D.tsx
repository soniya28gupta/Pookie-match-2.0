import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { useTheme } from '../context/ThemeContext';
import type { AvatarConfig } from '../types';

export function buildAvatarGroup(config: AvatarConfig): {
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
    new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.25, depthWrite: false })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.01;
  group.add(shadowPlane);

  // Legs (grounded at y = 0)
  const legGeo = new THREE.CapsuleGeometry(0.11, 0.32, 6, 12);
  const pantMat = new THREE.MeshStandardMaterial({ color: '#272038', roughness: 0.72, metalness: 0.05 });
  const leftLeg = new THREE.Mesh(legGeo, pantMat);
  leftLeg.position.set(-0.16, 0.28, 0);
  leftLeg.castShadow = true;
  const rightLeg = new THREE.Mesh(legGeo, pantMat);
  rightLeg.position.set(0.16, 0.28, 0);
  rightLeg.castShadow = true;
  group.add(leftLeg, rightLeg);

  // Shoes
  const shoeGeo = new THREE.BoxGeometry(0.18, 0.1, 0.28);
  const shoeMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, metalness: 0.1 });
  const leftShoe = new THREE.Mesh(shoeGeo, shoeMat);
  leftShoe.position.set(-0.16, 0.06, 0.04);
  const rightShoe = new THREE.Mesh(shoeGeo, shoeMat);
  rightShoe.position.set(0.16, 0.06, 0.04);
  group.add(leftShoe, rightShoe);

  // Torso (primary silhouette)
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.42, 8, 16), outfitMat);
  torso.position.y = 0.86;
  torso.castShadow = true;
  group.add(torso);

  // Outfit collar / lapel accent
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.045, 8, 20), accentMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 1.16;
  group.add(collar);

  // Arms
  const armGeo = new THREE.CapsuleGeometry(0.085, 0.34, 6, 10);
  const leftArm = new THREE.Mesh(armGeo, outfitMat);
  leftArm.position.set(-0.38, 0.88, 0);
  leftArm.rotation.z = 0.18;
  leftArm.castShadow = true;
  const rightArm = new THREE.Mesh(armGeo, outfitMat);
  rightArm.position.set(0.38, 0.88, 0);
  rightArm.rotation.z = -0.18;
  rightArm.castShadow = true;
  group.add(leftArm, rightArm);

  // Head Group
  const head = new THREE.Group();
  head.position.y = 1.52;
  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 20), skinMat);
  cranium.castShadow = true;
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

  // Cheeks
  const blushMat = new THREE.MeshStandardMaterial({ color: '#fb7185', roughness: 0.7 });
  const cheekL = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), blushMat);
  cheekL.scale.set(1.2, 0.65, 0.4);
  cheekL.position.set(-0.19, -0.05, 0.27);
  const cheekR = cheekL.clone();
  cheekR.position.x = 0.19;
  head.add(cheekL, cheekR);

  // Smile arc
  const smileGeo = new THREE.TorusGeometry(0.07, 0.015, 8, 16, Math.PI);
  const smile = new THREE.Mesh(smileGeo, new THREE.MeshStandardMaterial({ color: '#9f1239', roughness: 0.4 }));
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
    for (let i = -2; i <= 2; i++) {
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
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.375, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.45), capMat);
    dome.position.y = 0.04;
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.03, 18, 1, false, -Math.PI * 0.45, Math.PI * 0.9), capMat);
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

export function Avatar3DCanvas({
  config,
  heightClass = 'h-72',
  interactive = true,
  onExportReady,
}: {
  config: AvatarConfig;
  heightClass?: string;
  interactive?: boolean;
  onExportReady?: (exportGlb: () => void) => void;
}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const { resolvedTheme } = useTheme();
  const configRef = useRef(config);
  configRef.current = config;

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

    const width = container.clientWidth || 320;
    const height = container.clientHeight || 280;

    const renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance', alpha: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const bgHex = resolvedTheme === 'dark' ? '#160e24' : '#f7f1fc';
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.04);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
    camera.position.set(0, 1.35, 3.25);

    const hemi = new THREE.HemisphereLight('#fff5fb', '#4c1d95', 0.9);
    const key = new THREE.DirectionalLight('#fff8eb', 1.45);
    key.position.set(2.8, 4.2, 3.2);
    key.castShadow = !isSoftwareGl;
    const rim = new THREE.DirectionalLight('#ec4899', 0.75);
    rim.position.set(-2.5, 2.2, -2.8);
    scene.add(hemi, key, rim);

    // Stage Pedestal
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 0.95, 0.12, 32),
      new THREE.MeshStandardMaterial({
        color: resolvedTheme === 'dark' ? '#2c1c45' : '#eadcf8',
        roughness: 0.35,
        metalness: 0.2,
      })
    );
    pedestal.position.y = -0.06;
    pedestal.receiveShadow = true;
    scene.add(pedestal);

    const built = buildAvatarGroup(configRef.current);
    scene.add(built.group);

    let controls: OrbitControls | null = null;
    if (interactive) {
      controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 1.0, 0);
      controls.enablePan = false;
      controls.enableDamping = !isSoftwareGl;
      controls.minDistance = 2.1;
      controls.maxDistance = 5.2;
      controls.maxPolarAngle = Math.PI * 0.54;
      controls.update();
    }

    if (onExportReady) {
      onExportReady(() => {
        const exporter = new GLTFExporter();
        exporter.parse(
          built.group,
          (result) => {
            const blob =
              result instanceof ArrayBuffer
                ? new Blob([result], { type: 'model/gltf-binary' })
                : new Blob([JSON.stringify(result)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = result instanceof ArrayBuffer ? 'pookie-avatar.glb' : 'pookie-avatar.gltf';
            a.click();
            URL.revokeObjectURL(url);
          },
          () => {},
          { binary: true }
        );
      });
    }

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
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function animate() {
      if (disposed) return;
      const t = clock.getElapsedTime();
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
      } else if (pose === 'dance') {
        built.group.rotation.y = Math.sin(t * 3) * 0.4;
        leftArm.rotation.z = 0.6 + Math.sin(t * 6) * 0.4;
        rightArm.rotation.z = -0.6 - Math.cos(t * 6) * 0.4;
        built.group.position.y = Math.abs(Math.sin(t * 6)) * 0.09;
      } else if (pose === 'celebrate') {
        leftArm.rotation.z = 2.4;
        rightArm.rotation.z = -2.4;
        built.group.position.y = Math.abs(Math.sin(t * 7)) * 0.14;
      } else if (pose === 'sit') {
        built.group.position.y = -0.18;
        leftLeg.rotation.x = -1.2;
        rightLeg.rotation.x = -1.2;
      } else if (pose === 'sleep') {
        head.rotation.x = 0.35;
        head.rotation.z = Math.sin(t * 1.4) * 0.08;
      } else {
        built.group.rotation.y = Math.sin(t * 0.8) * 0.15;
        leftArm.rotation.z = 0.18 + Math.sin(t * 1.6) * 0.04;
        rightArm.rotation.z = -0.18 - Math.sin(t * 1.6) * 0.04;
      }

      controls?.update();
      renderer.render(scene, camera);
      if (isSoftwareGl) afterDraw(animate);
      else frameId = requestAnimationFrame(animate);
    }

    animate();

    const ro = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = container.clientWidth || 320;
      const h = container.clientHeight || 280;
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
      controls?.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material?.dispose();
        }
      });
      renderer.dispose();
    };
  }, [config, resolvedTheme, interactive]);

  return <div ref={mountRef} className={`w-full ${heightClass} rounded-2xl overflow-hidden`} />;
}
