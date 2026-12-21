import './hermesPolyfills';
import * as THREE from 'three';

/**
 * Creates a Three.js WebGLRenderer compatible with expo-gl in React Native Hermes.
 * Provides a mock HTMLCanvasElement and safe getContextAttributes so Three.js
 * never references browser globals like `document` or `canvas.style`.
 */
export function createExpoWebGLRenderer(gl: any): THREE.WebGLRenderer {
  const width = Math.max(1, Number(gl?.drawingBufferWidth) || 300);
  const height = Math.max(1, Number(gl?.drawingBufferHeight) || 300);

  if (gl && typeof gl.getContextAttributes !== 'function') {
    gl.getContextAttributes = () => ({
      alpha: true,
      antialias: true,
      depth: true,
      failIfMajorPerformanceCaveat: false,
      powerPreference: 'default',
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      stencil: false,
    });
  } else if (gl && typeof gl.getContextAttributes === 'function') {
    const original = gl.getContextAttributes;
    gl.getContextAttributes = () => {
      try {
        return (
          original.call(gl) || {
            alpha: true,
            antialias: true,
            depth: true,
            stencil: false,
            premultipliedAlpha: true,
            preserveDrawingBuffer: false,
            failIfMajorPerformanceCaveat: false,
            powerPreference: 'default',
          }
        );
      } catch {
        return {
          alpha: true,
          antialias: true,
          depth: true,
          stencil: false,
          premultipliedAlpha: true,
          preserveDrawingBuffer: false,
          failIfMajorPerformanceCaveat: false,
          powerPreference: 'default',
        };
      }
    };
  }

  const mockCanvas: any = {
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    style: { width: `${width}px`, height: `${height}px` },
    addEventListener: () => {},
    removeEventListener: () => {},
    setAttribute: () => {},
    getContext: () => gl,
  };

  const renderer = new THREE.WebGLRenderer({
    canvas: mockCanvas,
    context: gl,
    antialias: true,
    alpha: true,
  });
  renderer.setSize(width, height, false);
  return renderer;
}
