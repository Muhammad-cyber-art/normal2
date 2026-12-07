import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const nodeModulesDir = path.join(rootDir, 'node_modules');

// Remove unused packages and source maps to reduce bundle size
const pathsToRemove = [
  'node_modules/@google/genai',
  'node_modules/motion',
  'node_modules/framer-motion',
  'node_modules/motion-dom',
  'node_modules/web-streams-polyfill',
  'node_modules/@firebase/firestore',
  'node_modules/@firebase/firestore-compat',
  'node_modules/@firebase/database',
  'node_modules/@firebase/database-compat',
  'node_modules/@firebase/crashlytics',
  'node_modules/@firebase/ai',
  'node_modules/@firebase/storage',
  'node_modules/@firebase/storage-compat',
  'node_modules/@firebase/data-connect',
  'node_modules/@firebase/messaging',
  'node_modules/@firebase/remote-config',
  'node_modules/@firebase/functions',
  'node_modules/@firebase/functions-compat',
  'node_modules/@firebase/analytics',
  'node_modules/@firebase/analytics-compat',
  'node_modules/@firebase/performance',
  'node_modules/@firebase/app-check',
  'node_modules/@firebase/auth-compat',
  'node_modules/firebase/compat',
  'node_modules/@google-cloud/firestore',
  'node_modules/@google-cloud/storage',
  'node_modules/@grpc',
  'node_modules/@opentelemetry',
  'node_modules/drizzle-orm/mysql-core',
  'node_modules/drizzle-orm/sqlite-core',
  'node_modules/drizzle-orm/singlestore-core',
];

let removedCount = 0;

for (const relPath of pathsToRemove) {
  const fullPath = path.join(rootDir, relPath);
  if (fs.existsSync(fullPath)) {
    fs.rmSync(fullPath, { recursive: true, force: true });
    removedCount++;
  }
}

// Remove source maps
function removeSourceMaps(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeSourceMaps(fullPath);
    } else if (entry.isFile() && entry.name.endsWith('.map')) {
      try {
        fs.rmSync(fullPath, { force: true });
        removedCount++;
      } catch {
        // ignore
      }
    }
  }
}

removeSourceMaps(nodeModulesDir);
console.log(`[postbuild] Cleaned ${removedCount} unused artifacts and sourcemaps.`);
