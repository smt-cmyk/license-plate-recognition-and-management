import type {
  ManualOncomingBurst,
  MonitorSettings,
  MotorcycleCapture,
  PlateSighting,
  RoutePoint,
  UnreadableCapture,
} from '../types/anpr';

const SETTINGS_KEY = 'pelakbin-settings-v2';
const DB_NAME = 'pelakbin-offline-db';
const DB_VERSION = 3;

export const DEFAULT_SETTINGS: MonitorSettings = {
  resolution: '3840x2160',
  parallelWorkers: 10,
  scanFps: 10,
  trafficDensity: 'heavy10',
  cooldownSeconds: 10,
  alarmEnabled: true,
  autoBurstOnSecondPass: true,
  autoBurstOnThirdPass: true,
  zoomLevel: 1.0,
  brightness: 108,
  contrast: 112,
  sharpness: 65,
  hdrEnhance: true,
  stabilizationEnabled: true,
  stabilizationStrength: 'standard',
  nightBoost: false,
  nightAntiGlare: true,
  nightIrMonochrome: false,
  autoNightDetection: true,
  exposureGain: 1.5,
  cameraDeviceMode: 'external-night',
  selectedDeviceId: '',
  nightResolution: '3840x2160',
  facingMode: 'environment',
  torchEnabled: false,
  gpsMode: 'simulator',
  manualLocation: {
    lat: 35.7219,
    lng: 51.3347,
    speedKmh: 38,
    label: 'تهران — بزرگراه همت',
  },
  stopMinSeconds: 4,
  occlusionMemoryEnabled: true,
  voiceBehaviorAlerts: true,
};

let dbPromise: Promise<IDBDatabase> | null = null;

export function loadSettings(): MonitorSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: MonitorSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('sightings')) {
        db.createObjectStore('sightings', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('unreadable')) {
        db.createObjectStore('unreadable', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('routes')) {
        db.createObjectStore('routes', { keyPath: 'timestamp' });
      }
      if (!db.objectStoreNames.contains('motorcycles')) {
        db.createObjectStore('motorcycles', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('manualBursts')) {
        db.createObjectStore('manualBursts', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function loadAllPersistedData(): Promise<{
  sightings: PlateSighting[];
  unreadable: UnreadableCapture[];
  routePoints: RoutePoint[];
  motorcycles: MotorcycleCapture[];
  manualBursts: ManualOncomingBurst[];
}> {
  try {
    const db = await openDb();
    const readStore = <T,>(storeName: string): Promise<T[]> =>
      new Promise((resolve) => {
        if (!db.objectStoreNames.contains(storeName)) {
          resolve([]);
          return;
        }
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve((req.result as T[]) || []);
        req.onerror = () => resolve([]);
      });

    const [sightings, unreadable, routePoints, motorcycles, manualBursts] =
      await Promise.all([
        readStore<PlateSighting>('sightings'),
        readStore<UnreadableCapture>('unreadable'),
        readStore<RoutePoint>('routes'),
        readStore<MotorcycleCapture>('motorcycles'),
        readStore<ManualOncomingBurst>('manualBursts'),
      ]);

    sightings.sort((a, b) => b.timestamp - a.timestamp);
    unreadable.sort((a, b) => b.timestamp - a.timestamp);
    routePoints.sort((a, b) => a.timestamp - b.timestamp);
    motorcycles.sort((a, b) => b.timestamp - a.timestamp);
    manualBursts.sort((a, b) => b.timestamp - a.timestamp);

    return { sightings, unreadable, routePoints, motorcycles, manualBursts };
  } catch {
    return {
      sightings: [],
      unreadable: [],
      routePoints: [],
      motorcycles: [],
      manualBursts: [],
    };
  }
}

const MAX_SIGHTINGS = 400;
const MAX_UNREADABLE = 180;
const MAX_ROUTE_POINTS = 1500;
const MAX_MOTORCYCLES = 250;
const MAX_MANUAL_BURSTS = 100;

async function pruneOldestRecords(
  db: IDBDatabase,
  storeName: 'sightings' | 'unreadable' | 'routes' | 'motorcycles' | 'manualBursts',
  limit: number,
  forceDropCount = 0
): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as Array<Record<string, unknown>>) || [];
        const targetKeep = Math.max(0, limit - forceDropCount);
        if (items.length <= targetKeep) {
          resolve();
          return;
        }
        const excess = items.length - targetKeep;
        if (storeName === 'sightings') {
          // Prune pass===1 oldest low-priority sightings first; preserve 2X/3X archives longer
          const sorted = [...items].sort((a, b) => {
            const passA = Number(a.passNumber ?? 1) >= 2 ? 1 : 0;
            const passB = Number(b.passNumber ?? 1) >= 2 ? 1 : 0;
            if (passA !== passB) return passA - passB;
            return Number(a.timestamp ?? 0) - Number(b.timestamp ?? 0);
          });
          for (let i = 0; i < excess; i++) {
            const key = sorted[i]?.id;
            if (key !== undefined) store.delete(key as IDBValidKey);
          }
        } else {
          const keyField = storeName === 'routes' ? 'timestamp' : 'id';
          const sorted = [...items].sort(
            (a, b) => Number(a.timestamp ?? 0) - Number(b.timestamp ?? 0)
          );
          for (let i = 0; i < excess; i++) {
            const key = sorted[i]?.[keyField];
            if (key !== undefined) store.delete(key as IDBValidKey);
          }
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function putRecord(
  storeName: 'sightings' | 'unreadable' | 'routes' | 'motorcycles' | 'manualBursts',
  record: unknown
): Promise<void> {
  const limit =
    storeName === 'sightings'
      ? MAX_SIGHTINGS
      : storeName === 'unreadable'
        ? MAX_UNREADABLE
        : storeName === 'motorcycles'
          ? MAX_MOTORCYCLES
          : storeName === 'manualBursts'
            ? MAX_MANUAL_BURSTS
            : MAX_ROUTE_POINTS;

  const tryWrite = (db: IDBDatabase): Promise<void> =>
    new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

  try {
    const db = await openDb();
    try {
      await tryWrite(db);
      void pruneOldestRecords(db, storeName, limit);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'QuotaExceededError') {
        await pruneOldestRecords(db, 'sightings', Math.floor(MAX_SIGHTINGS / 2), 40);
        await pruneOldestRecords(db, 'unreadable', Math.floor(MAX_UNREADABLE / 2), 20);
        await tryWrite(db);
      }
    }
  } catch {
    // Ignore IDB errors
  }
}

async function deleteRecord(storeName: string, key: string | number): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
  } catch {
    // Ignore IDB errors
  }
}

export function saveSighting(sighting: PlateSighting): void {
  void putRecord('sightings', sighting);
}

export function deleteSightingRecord(id: string): void {
  void deleteRecord('sightings', id);
}

export function saveUnreadableCapture(cap: UnreadableCapture): void {
  void putRecord('unreadable', cap);
}

export function deleteUnreadableRecord(id: string): void {
  void deleteRecord('unreadable', id);
}

export function saveRoutePoint(pt: RoutePoint): void {
  void putRecord('routes', pt);
}

export function saveMotorcycleCapture(moto: MotorcycleCapture): void {
  void putRecord('motorcycles', moto);
}

export function deleteMotorcycleRecord(id: string): void {
  void deleteRecord('motorcycles', id);
}

export function saveManualOncomingBurst(burst: ManualOncomingBurst): void {
  void putRecord('manualBursts', burst);
}

export function deleteManualOncomingBurst(id: string): void {
  void deleteRecord('manualBursts', id);
}

export async function clearAllPersistedData(): Promise<void> {
  try {
    const db = await openDb();
    for (const store of ['sightings', 'unreadable', 'routes', 'motorcycles', 'manualBursts']) {
      if (!db.objectStoreNames.contains(store)) continue;
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
    }
  } catch {
    // Ignore
  }
}
