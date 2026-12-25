import express from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getDb } from './server/db';
import { createApiRouter } from './server/routes';
import { seedDemoData } from './server/seed';

async function startServer() {
  const db = getDb();
  seedDemoData(db, false);

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  app.use('/api', createApiRouter(db));

  const distDir = resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) {
        return next();
      }
      res.sendFile(resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Gestor de Estoque de Sumos ativo em http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Erro ao iniciar servidor:', err);
  process.exit(1);
});
