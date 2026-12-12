import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.playwright-cli',
  '.aistudio',
]);

const ALLOWED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.json',
  '.css',
  '.html',
  '.svg',
  '.webmanifest',
  '.md',
]);

async function collectProjectSourceFiles(
  baseDir: string,
  relDir = ''
): Promise<Array<{ path: string; content: string }>> {
  const fullDir = relDir ? path.join(baseDir, relDir) : baseDir;
  const entries = await fs.readdir(fullDir, { withFileTypes: true });
  const collected: Array<{ path: string; content: string }> = [];

  for (const entry of entries) {
    if (EXCLUDED_DIRS.has(entry.name)) continue;
    if (entry.name.startsWith('.env')) continue;

    const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
    const absPath = path.join(baseDir, relPath);

    if (entry.isDirectory()) {
      const nested = await collectProjectSourceFiles(baseDir, relPath);
      collected.push(...nested);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext) && entry.name !== '.env.example') continue;
      const stat = await fs.stat(absPath);
      if (stat.size > 512 * 1024) continue;
      const content = await fs.readFile(absPath, 'utf8');
      collected.push({ path: relPath, content });
    }
  }

  return collected;
}

async function startServer() {
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'offline-local-anpr' });
  });

  app.get('/api/source-archive', async (_req, res) => {
    try {
      const files = await collectProjectSourceFiles(__dirname);
      files.sort((a, b) => a.path.localeCompare(b.path));
      res.json({
        appName: 'PelakBin',
        totalFiles: files.length,
        generatedAt: new Date().toISOString(),
        files,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to collect project files',
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PelakBin server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
