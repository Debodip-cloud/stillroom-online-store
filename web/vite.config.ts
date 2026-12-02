import { defineConfig } from 'vite';

const proxy = { '/api': process.env.STILLROOM_API_URL ?? 'http://127.0.0.1:5091' };
export default defineConfig({ server: { proxy }, preview: { proxy } });
