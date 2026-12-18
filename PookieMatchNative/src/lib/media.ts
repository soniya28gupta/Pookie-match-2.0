import { API_BASE_URL } from './api';

const LOCAL_FEMALE_PORTRAITS = [
  '/src/assets/images/demo_portrait_soniya_1797514955562.jpg',
  '/src/assets/images/demo_portrait_ananya_1797514955928.jpg',
  '/src/assets/images/demo_portrait_meera_1797514956756.jpg',
];

const LOCAL_MALE_PORTRAITS = [
  '/src/assets/images/demo_portrait_rohan_1797514956221.jpg',
  '/src/assets/images/demo_portrait_kabir_1797514956392.jpg',
  '/src/assets/images/demo_portrait_arjun_1797514958479.jpg',
];

function hashSeed(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return h;
}

/**
 * Resolves a profile/message image URI for Android Fresco/Image,
 * returning null for SVG data URIs that React Native Android cannot decode.
 */
export function resolveMediaUri(photo?: string | null): string | null {
  if (!photo || photo.startsWith('data:image/svg+xml')) return null;
  if (photo.startsWith('http') || photo.startsWith('data:') || photo.startsWith('file:')) {
    return photo;
  }
  return `${API_BASE_URL}${photo}`;
}

/**
 * Builds an ordered list of photo URIs for a Discover profile card slot,
 * falling back from explicit server URLs to randomuser/picsum HTTPS photos
 * and finally bundled backend demo portraits.
 */
export function getDiscoverPhotoCandidates(profile: any, slot: number): string[] {
  const photos: string[] = Array.isArray(profile?.photos) ? profile.photos : [];
  const resolved = resolveMediaUri(photos[slot]);
  const seed = String(profile?.id || profile?.name || `slot-${slot}`);
  const demoMatch = /^demo-(\d+)$/.exec(String(profile?.id || ''));
  const demoIdx = demoMatch ? Math.max(0, Number(demoMatch[1]) - 1) : hashSeed(seed);
  const isFemale = demoIdx % 2 === 0;
  const gender = isFemale ? 'women' : 'men';
  const portraitNum = 10 + ((demoIdx * 3) % 75);
  const localPool = isFemale ? LOCAL_FEMALE_PORTRAITS : LOCAL_MALE_PORTRAITS;
  const localFallback = `${API_BASE_URL}${localPool[demoIdx % localPool.length]}`;

  const candidates: string[] = [];
  if (resolved) candidates.push(resolved);
  if (slot === 0) {
    candidates.push(`https://randomuser.me/api/portraits/${gender}/${portraitNum}.jpg`);
  }
  candidates.push(`https://picsum.photos/seed/${encodeURIComponent(`${seed}-vibe-${slot}`)}/600/800`);
  candidates.push(localFallback);
  return Array.from(new Set(candidates));
}
