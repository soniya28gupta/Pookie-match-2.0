// Polyfills required by Three.js r187+ on React Native Hermes
const g = globalThis as any;

if (typeof g.FinalizationRegistry === 'undefined') {
  g.FinalizationRegistry = class FinalizationRegistryPolyfill {
    constructor(_callback?: (heldValue: unknown) => void) {}
    register(_target: object, _heldValue?: unknown, _unregisterToken?: object) {}
    unregister(_unregisterToken: object) {
      return false;
    }
  };
}

if (typeof g.WeakRef === 'undefined') {
  g.WeakRef = class WeakRefPolyfill<T extends object> {
    private ref: T;
    constructor(target: T) {
      this.ref = target;
    }
    deref(): T | undefined {
      return this.ref;
    }
  };
}
