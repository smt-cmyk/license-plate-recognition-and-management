import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import JSZip from 'jszip';
import firebaseConfig from '../../firebase-applet-config.json';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}

// Strict in-memory token caching (never persisted to localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface SourceArchiveManifest {
  appName: string;
  totalFiles: number;
  generatedAt: string;
  files: Array<{ path: string; content: string }>;
}

export function initDriveAuthListener(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
): () => void {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function googleDriveSignIn(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('توکن دسترسی Google Drive دریافت نشد.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export async function googleDriveLogout(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export async function fetchAndZipProjectSource(): Promise<{
  blob: Blob;
  fileName: string;
  totalFiles: number;
}> {
  const res = await fetch('/api/source-archive');
  if (!res.ok) {
    throw new Error('دریافت فایل‌های کد پروژه ناموفق بود.');
  }
  const manifest = (await res.json()) as SourceArchiveManifest;
  const zip = new JSZip();

  for (const file of manifest.files) {
    zip.file(file.path, file.content);
  }

  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const fileName = `PelakBin-Source-${stamp}.zip`;
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return { blob, fileName, totalFiles: manifest.totalFiles };
}

export async function ensurePelakBinFolder(accessToken: string): Promise<string | null> {
  const query = encodeURIComponent(
    "name='PelakBin-Backups' and mimeType='application/vnd.google-apps.folder' and trashed=false"
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (searchRes.ok) {
    const data = (await searchRes.json()) as { files?: Array<{ id: string }> };
    if (data.files && data.files.length > 0) {
      return data.files[0].id;
    }
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: 'PelakBin-Backups',
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) return null;
  const created = (await createRes.json()) as { id?: string };
  return created.id ?? null;
}

export async function uploadBlobToGoogleDrive(
  accessToken: string,
  blob: Blob,
  fileName: string,
  mimeType: string,
  description: string
): Promise<DriveFileSummary> {
  const folderId = await ensurePelakBinFolder(accessToken);
  const metadata: Record<string, unknown> = {
    name: fileName,
    mimeType,
    description,
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', blob, fileName);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`خطا در آپلود به Google Drive: ${errText || res.status}`);
  }
  return (await res.json()) as DriveFileSummary;
}

export async function listAppDriveFiles(accessToken: string): Promise<DriveFileSummary[]> {
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?q=trashed=false&orderBy=modifiedTime desc&pageSize=20&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error('خواندن فهرست فایل‌های Google Drive ناموفق بود.');
  }
  const data = (await res.json()) as { files?: DriveFileSummary[] };
  return (data.files ?? []).filter(
    (f) => f.mimeType !== 'application/vnd.google-apps.folder'
  );
}

export async function deleteAppDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error('حذف فایل از Google Drive ناموفق بود.');
  }
}
