import type {
  ActivityStatus,
  AvatarAccessory,
  AvatarConfig,
  AvatarExpression,
  AvatarHairStyle,
  AvatarOutfit,
  MapObjectCatalogItem,
  SocialMapVenue,
  SyncQuestion,
  UserProfile,
} from '../src/types.js';

export const FEATURED_PORTRAITS = {
  soniya: '/src/assets/images/demo_portrait_soniya_1797514955562.jpg',
  rohan: '/src/assets/images/demo_portrait_rohan_1797514956221.jpg',
  ananya: '/src/assets/images/demo_portrait_ananya_1797514955928.jpg',
  kabir: '/src/assets/images/demo_portrait_kabir_1797514956392.jpg',
  meera: '/src/assets/images/demo_portrait_meera_1797514956756.jpg',
  arjun: '/src/assets/images/demo_portrait_arjun_1797514958479.jpg',
};

export const ACTIVITY_OPTIONS: Array<{ type: ActivityStatus['type']; label: string; emoji: string }> = [
  { type: 'walking', label: 'Walking', emoji: '🚶' },
  { type: 'studying', label: 'Studying', emoji: '📚' },
  { type: 'gaming', label: 'Gaming', emoji: '🎮' },
  { type: 'music', label: 'Listening to music', emoji: '🎧' },
  { type: 'eating', label: 'Eating', emoji: '🍕' },
  { type: 'travelling', label: 'Travelling', emoji: '🚗' },
  { type: 'shopping', label: 'Shopping', emoji: '🛍️' },
  { type: 'relaxing', label: 'Relaxing', emoji: '🌴' },
  { type: 'sleeping', label: 'Sleeping', emoji: '😴' },
];

export const SYNC_QUESTION_BANK: SyncQuestion[] = [
  {
    id: 'q1',
    category: 'Weekends',
    prompt: 'What is your ideal weekend?',
    options: ['Sunrise cafe & bookshop', 'Road trip with loud playlist', 'Cozy co-op gaming & ramen', 'Art gallery & rooftop dinner'],
  },
  {
    id: 'q2',
    category: 'Travel',
    prompt: 'Beach or mountains?',
    options: ['Golden sunset beach', 'Misty pine mountains', 'Coastal cliffside town', 'City lights & night markets'],
  },
  {
    id: 'q3',
    category: 'Vibe',
    prompt: 'Movies or travelling?',
    options: ['Indie cinema marathon', 'Spontaneous weekend flight', 'Drive-in under the stars', 'Food tour in a new city'],
  },
  {
    id: 'q4',
    category: 'Rhythm',
    prompt: 'Morning person or night owl?',
    options: ['6 AM iced coffee club', 'Slow Sunday bruncher', 'Midnight stargazer', 'Golden-hour explorer'],
  },
  {
    id: 'q5',
    category: 'Connection',
    prompt: 'What matters most in a close bond?',
    options: ['Inside jokes & playfulness', 'Deep late-night honesty', 'Showing up consistently', 'Shared curiosity & adventure'],
  },
  {
    id: 'q6',
    category: 'Adventure',
    prompt: 'What is your favourite type of adventure?',
    options: ['Hidden cafe treasure hunt', 'Kayaking or coastal hike', 'Midnight street-food crawl', 'Learning a new creative craft'],
  },
  {
    id: 'q7',
    category: 'Music',
    prompt: 'Pick the soundtrack for a first date drive:',
    options: ['Dreamy synth-pop', 'Acoustic indie & lo-fi', 'Upbeat Bollywood & pop', 'Retro 90s R&B'],
  },
  {
    id: 'q8',
    category: 'Food',
    prompt: 'Your go-to comfort bite together?',
    options: ['Wood-fired sourdough pizza', 'Steaming dumplings & boba', 'Gelato walk at twilight', 'Homemade tacos & mocktails'],
  },
  {
    id: 'q9',
    category: 'Play',
    prompt: 'Pick our Arcade night energy:',
    options: ['Friendly competitive rematch', 'Co-op puzzle solving', 'Sketch & laugh uncontrollably', 'Spin Truth or Dare'],
  },
  {
    id: 'q10',
    category: 'Style',
    prompt: 'How do you plan surprises?',
    options: ['Handwritten clues & mini gifts', 'Spontaneous last-minute invite', 'Curated playlist & picnic', 'Shared bucket-list map'],
  },
  {
    id: 'q11',
    category: 'Pets',
    prompt: 'On a park walk, what stops you first?',
    options: ['Golden retriever puppy', 'Street acoustic guitarist', 'Matcha cart with pastries', 'Sunlit flower market'],
  },
  {
    id: 'q12',
    category: 'Future',
    prompt: 'Dream micro-vacation for two?',
    options: ['Kyoto tea houses', 'Goa quiet beach cottage', 'Alpine cabin with fireplace', 'Lisbon tram & pastel streets'],
  },
];

// Streamlined 3D Treasure & Collectible Catalog (NO furniture or room decoration clutter)
export const COLLECTIBLE_CATALOG: MapObjectCatalogItem[] = [
  {
    id: 'cat-chest',
    name: 'Mystery Treasure Chest',
    kind: '3d',
    emoji: '🪙',
    modelType: 'chest',
    color: '#f59e0b',
    points: 120,
    requiresKey: true,
    description: 'Locked chest holding bonus treasure points. Find a Golden Key in the arena to unlock!',
  },
  {
    id: 'cat-key',
    name: 'Golden Arena Key',
    kind: '3d',
    emoji: '🗝️',
    modelType: 'key',
    color: '#fbbf24',
    points: 45,
    requiresKey: false,
    description: 'Collect keys to unlock Mystery Treasure Chests for big point bursts.',
  },
  {
    id: 'cat-heart',
    name: 'Crystal Heart Gem',
    kind: '3d',
    emoji: '💖',
    modelType: 'heart_gem',
    color: '#ec4899',
    points: 60,
    requiresKey: false,
    description: 'Floating radiant heart collectible you can tap to collect or drop for friends.',
  },
  {
    id: 'cat-gift',
    name: 'Surprise Gift Drop',
    kind: '3d',
    emoji: '🎁',
    modelType: 'gift',
    color: '#8b5cf6',
    points: 75,
    requiresKey: false,
    description: 'Ribboned gift box ready to hide around any cafe or park arena.',
  },
  {
    id: 'cat-star',
    name: 'Prism Star Coin',
    kind: '3d',
    emoji: '⭐',
    modelType: 'star',
    color: '#f43f5e',
    points: 50,
    requiresKey: false,
    description: 'Spinning star collectible that boosts your venue leaderboard score.',
  },
  {
    id: 'cat-mascot',
    name: 'Pookie Mascot Charm',
    kind: '3d',
    emoji: '🧸',
    modelType: 'mascot',
    color: '#a855f7',
    points: 80,
    requiresKey: false,
    description: 'Cute collectible character figure placed for friends to discover.',
  },
  {
    id: 'cat-sticker-heart',
    name: 'Sparkle Heart Sticker',
    kind: 'sticker',
    emoji: '💘',
    modelType: 'sticker',
    color: '#ec4899',
    points: 25,
    requiresKey: false,
    description: 'Floating 2D/3D billboard sticker collectible.',
  },
  {
    id: 'cat-sticker-coffee',
    name: 'Matcha Date Sticker',
    kind: 'sticker',
    emoji: '🧋',
    modelType: 'sticker',
    color: '#10b981',
    points: 25,
    requiresKey: false,
    description: 'Playful 2D cafe-vibe sticker drop for venue hunts.',
  },
  {
    id: 'cat-sticker-latte',
    name: 'Cafe Latte Card',
    kind: 'sticker',
    emoji: '☕',
    modelType: 'sticker',
    color: '#f97316',
    points: 30,
    requiresKey: false,
    description: 'Warm 2D coffee-table card you can drop at any nearby cafe.',
  },
  {
    id: 'cat-sticker-food',
    name: 'Dinner Date Sticker',
    kind: 'sticker',
    emoji: '🍕',
    modelType: 'sticker',
    color: '#eab308',
    points: 30,
    requiresKey: false,
    description: 'Fun 2D foodie sticker to place on restaurant tables.',
  },
];

function buildDemoPortraitUrl(idx: number): string {
  const gender = idx % 2 === 0 ? 'women' : 'men';
  const portraitId = 10 + ((idx * 3) % 75);
  return `https://randomuser.me/api/portraits/${gender}/${portraitId}.jpg`;
}

function buildDemoLifestyleUrl(id: string, slot: number): string {
  return `https://picsum.photos/seed/${encodeURIComponent(`${id}-vibe-${slot}`)}/600/800`;
}

const DEMO_NAMES = [
  'Soniya', 'Rohan', 'Ananya', 'Kabir', 'Meera', 'Arjun',
  'Diya', 'Vikram', 'Tara', 'Aarav', 'Naina', 'Dev',
  'Riya', 'Karan', 'Ishita', 'Neel', 'Sana', 'Siddharth',
  'Kavya', 'Vivaan', 'Zoya', 'Aditya', 'Mira', 'Pranav',
  'Aisha', 'Reyansh', 'Kiara', 'Harsh', 'Shreya', 'Dhruv',
  'Niharika', 'Yash', 'Pooja', 'Manav', 'Avni', 'Ritvik',
  'Alisha', 'Kunal', 'Simran', 'Omkar', 'Pallavi', 'Varun',
  'Tanvi', 'Nikhil', 'Jhanvi', 'Aryan', 'Esha', 'Gaurav',
  'Chahat', 'Laksh', 'Suhani', 'Sameer', 'Mahi', 'Tejas',
];

const DEMO_BIOS = [
  'Rooftop espresso hunter, sunset playlist curator, and always down for a late-night arcade rematch.',
  'Pour-over perfectionist who sketches cafe corners and turns city walks into mini treasure hunts.',
  'Matcha enthusiast, indie cinema fan, and competitive Truth or Dare champion.',
  'Bookshop browser, acoustic guitar strummer, and weekend mountain trail explorer.',
  'Golden-hour photographer chasing coastal sunsets, street food gems, and great conversation.',
  'Twilight jam sessions, vintage vinyl hunting, and spontaneous road trips.',
  'Baking sourdough on Sundays, trying new ramen spots, and winning co-op escape rooms.',
  'Design nerd who loves art museums, cozy board games, and stargazing terraces.',
  'Travel journaling, matcha walks in leafy parks, and playlists for every mood.',
  'Midnight foodie, basketball pick-up games, and terrible puns that still make you laugh.',
];

const DEMO_INTEREST_SETS = [
  ['Coffee Dates', 'Indie Music', 'Rooftops', 'Arcade Games'],
  ['Photography', 'Hiking', 'Vinyl Records', 'Ramen'],
  ['Matcha', 'Sketching', 'Bookshops', 'Road Trips'],
  ['Acoustic Guitar', 'Travel', 'Street Food', 'Cinema'],
  ['Board Games', 'Cooking', 'Sunset Walks', 'Art Galleries'],
  ['Co-Op Puzzles', 'Cycling', 'Boba Tea', 'Stargazing'],
];

const DEMO_CITIES = ['Mumbai', 'Bengaluru', 'Delhi', 'Pune', 'Hyderabad', 'Jaipur', 'Goa', 'Chandigarh'];

const PALETTES: Array<[string, string, string]> = [
  ['#ec4899', '#a855f7', '#6366f1'],
  ['#f43f5e', '#d946ef', '#7c3aed'],
  ['#fb7185', '#c084fc', '#4f46e5'],
  ['#db2777', '#9333ea', '#3b82f6'],
  ['#f97316', '#ec4899', '#8b5cf6'],
];

const SKIN_TONES = ['#f6d2b8', '#eab896', '#d99b72', '#c28056', '#8d5636'];
const HAIR_COLORS = ['#1c1426', '#3d251e', '#5a3222', '#2b1f3a', '#7a4928'];
const HAIR_STYLES: AvatarHairStyle[] = ['wavy', 'bob', 'spiky', 'bun', 'curly', 'buzz'];
const OUTFITS: AvatarOutfit[] = ['hoodie', 'jacket', 'cardigan', 'tee', 'blazer'];
const ACCESSORIES: AvatarAccessory[] = ['none', 'glasses', 'headphones', 'cap', 'flower'];
const EXPRESSIONS: AvatarExpression[] = ['happy', 'wink', 'cool', 'excited', 'chill'];

export function createDemoProfiles() {
  const featuredPhotos = [
    FEATURED_PORTRAITS.soniya,
    FEATURED_PORTRAITS.rohan,
    FEATURED_PORTRAITS.ananya,
    FEATURED_PORTRAITS.kabir,
    FEATURED_PORTRAITS.meera,
    FEATURED_PORTRAITS.arjun,
  ];

  return DEMO_NAMES.map((name, idx) => {
    const id = `demo-${String(idx + 1).padStart(3, '0')}`;
    const palette = PALETTES[idx % PALETTES.length];
    const interests = DEMO_INTEREST_SETS[idx % DEMO_INTEREST_SETS.length];
    const primaryPhoto =
      idx < featuredPhotos.length
        ? featuredPhotos[idx]
        : buildDemoPortraitUrl(idx);

    const vibe2 = buildDemoLifestyleUrl(id, 2);
    const vibe3 = buildDemoLifestyleUrl(id, 3);

    const avatarConfig: AvatarConfig = {
      skinTone: SKIN_TONES[idx % SKIN_TONES.length],
      hairStyle: HAIR_STYLES[idx % HAIR_STYLES.length],
      hairColor: HAIR_COLORS[idx % HAIR_COLORS.length],
      outfit: OUTFITS[idx % OUTFITS.length],
      outfitColor: palette[0],
      accessory: ACCESSORIES[idx % ACCESSORIES.length],
      expression: EXPRESSIONS[idx % EXPRESSIONS.length],
      pose: 'idle',
    };

    return {
      id,
      name,
      age: 20 + (idx % 10), // Always 20–29 (strictly 18+)
      bio: DEMO_BIOS[idx % DEMO_BIOS.length],
      interests,
      photos: [primaryPhoto, vibe2, vibe3],
      city: DEMO_CITIES[idx % DEMO_CITIES.length],
      distanceKm: 1 + ((idx * 3) % 18),
      verificationStatus: 'demo' as const,
      isDemo: true,
      demoLabel: 'Synthetic Demo Profile',
      compatibilityHint: 74 + ((idx * 7) % 24),
      compatibilityTraits: [interests[0], interests[2]],
      avatarConfig,
      online: idx % 3 === 0,
    };
  });
}

export function createSeedUsers(): UserProfile[] {
  const now = Date.now();
  return [
    {
      id: 'user-soniya',
      email: 'soniya@pookiematch.demo',
      name: 'Soniya',
      age: 22,
      adultVerified: false,
      bio: 'Rooftop coffee lover, Three.js explorer & undefeated Compatibility Sync champion.',
      interests: ['Coffee Dates', 'Indie Music', '3D Map Hunts', 'Sketch Mode'],
      photos: [FEATURED_PORTRAITS.soniya],
      city: 'Mumbai',
      verificationStatus: 'NOT_STARTED',
      ageVerificationProvider: null,
      providerVerificationReference: null,
      verifiedAt: null,
      verificationExpiresAt: null,
      verificationUpdatedAt: now,
      isDemo: true,
      points: 420,
      badges: ['Early Explorer', 'Sync Star'],
      treasureInventory: [],
      themePreference: 'system',
      avatarConfig: {
        skinTone: '#eab896',
        hairStyle: 'wavy',
        hairColor: '#1c1426',
        outfit: 'blazer',
        outfitColor: '#c084fc',
        accessory: 'flower',
        expression: 'happy',
        pose: 'idle',
      },
      activityStatus: {
        type: 'relaxing',
        label: 'Relaxing',
        emoji: '🌴',
        updatedAt: now,
        expiresAt: null,
      },
      locationPrivacy: {
        sharingEnabled: false,
        ghostMode: true,
        shareMode: 'all_friends',
        allowedFriendIds: ['user-rohan'],
        excludedFriendIds: [],
        lastLat: null,
        lastLng: null,
        lastUpdatedAt: null,
        expiresAt: null,
      },
      blockedUserIds: [],
      notificationPrefs: {
        matches: true,
        messages: true,
        syncChallenges: true,
        mapTreasures: true,
      },
      online: false,
      lastSeenAt: now,
      createdAt: now - 86400000,
    },
    {
      id: 'user-rohan',
      email: 'rohan@pookiematch.demo',
      name: 'Rohan',
      age: 24,
      adultVerified: false,
      bio: 'Artisan cafe hunter, weekend guitarist & co-op escape room partner.',
      interests: ['Espresso', 'Guitar', 'Co-Op Escape', 'Treasure Hunts'],
      photos: [FEATURED_PORTRAITS.rohan],
      city: 'Mumbai',
      verificationStatus: 'NOT_STARTED',
      ageVerificationProvider: null,
      providerVerificationReference: null,
      verifiedAt: null,
      verificationExpiresAt: null,
      verificationUpdatedAt: now,
      isDemo: true,
      points: 380,
      badges: ['Treasure Seeker', 'Arcade Ace'],
      treasureInventory: [],
      themePreference: 'system',
      avatarConfig: {
        skinTone: '#d99b72',
        hairStyle: 'spiky',
        hairColor: '#1c1426',
        outfit: 'jacket',
        outfitColor: '#4d7c0f',
        accessory: 'headphones',
        expression: 'cool',
        pose: 'idle',
      },
      activityStatus: {
        type: 'music',
        label: 'Listening to music',
        emoji: '🎧',
        updatedAt: now,
        expiresAt: null,
      },
      locationPrivacy: {
        sharingEnabled: false,
        ghostMode: true,
        shareMode: 'all_friends',
        allowedFriendIds: ['user-soniya'],
        excludedFriendIds: [],
        lastLat: null,
        lastLng: null,
        lastUpdatedAt: null,
        expiresAt: null,
      },
      blockedUserIds: [],
      notificationPrefs: {
        matches: true,
        messages: true,
        syncChallenges: true,
        mapTreasures: true,
      },
      online: false,
      lastSeenAt: now,
      createdAt: now - 86400000,
    },
  ];
}

export function buildFallbackVenuesNear(lat: number, lng: number): SocialMapVenue[] {
  const offsets: Array<{
    suffix: string;
    name: string;
    category: SocialMapVenue['category'];
    dLat: number;
    dLng: number;
    address: string;
  }> = [
    { suffix: 'cafe-roastery', name: 'Velvet Bean Roastery & Cafe', category: 'cafe', dLat: 0.0042, dLng: 0.0038, address: 'Central Promenade' },
    { suffix: 'mall-plaza', name: 'Grand Galleria Mall', category: 'mall', dLat: -0.0051, dLng: 0.0064, address: 'Avenue District' },
    { suffix: 'park-garden', name: 'Rosewood Botanical Park', category: 'park', dLat: 0.0068, dLng: -0.0045, address: 'Parkside Boulevard' },
    { suffix: 'rest-bistro', name: 'Saffron & Twilight Bistro', category: 'restaurant', dLat: -0.0034, dLng: -0.0058, address: 'Market Square' },
    { suffix: 'cafe-matcha', name: 'Cloud Nine Matcha Bar', category: 'cafe', dLat: 0.0021, dLng: -0.0029, address: 'Arts Quarter' },
    { suffix: 'mall-arcade', name: 'Skyline City Atrium Mall', category: 'mall', dLat: 0.0085, dLng: 0.0052, address: 'North Plaza' },
    { suffix: 'attr-observatory', name: 'Sunset Promenade Point', category: 'attraction', dLat: -0.0072, dLng: 0.0019, address: 'Waterfront Walk' },
    { suffix: 'rest-kitchen', name: 'Copper Lantern Kitchen', category: 'restaurant', dLat: 0.0015, dLng: 0.0074, address: 'High Street' },
  ];

  const latCell = Math.round(lat * 100);
  const lngCell = Math.round(lng * 100);

  return offsets.map((o) => ({
    id: `venue-area-${latCell}-${lngCell}-${o.suffix}`,
    name: o.name,
    category: o.category,
    lat: Number((lat + o.dLat).toFixed(6)),
    lng: Number((lng + o.dLng).toFixed(6)),
    address: o.address,
    source: 'directory',
  }));
}
