import { fileURLToPath } from 'node:url';
import { copyFile } from 'node:fs/promises';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { isPublicSupabaseKey } from './shared/public-key.ts';

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, 'frontend', 'VITE_');
  const key =
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY || environment.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (key && !isPublicSupabaseKey(key))
    throw new Error('Frontend configuration must use a Supabase publishable or anon key.');
  return {
    root: 'frontend',
    resolve: { alias: { '@': fileURLToPath(new URL('./frontend/src', import.meta.url)) } },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'copy-legacy-admin',
        async closeBundle() {
          await Promise.all(
            ['admin.html', 'admin.css', 'admin.js'].map((file) =>
              copyFile(fileURLToPath(new URL(`./${file}`, import.meta.url)), `dist/${file}`),
            ),
          );
        },
      },
    ],
    envPrefix: 'VITE_',
    build: {
      outDir: '../dist',
      emptyOutDir: true,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ },
              { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            ],
          },
        },
      },
    },
  };
});
