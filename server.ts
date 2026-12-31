import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import {
  handleSendVerificationCode,
  handleVerificationConfig,
  handleVerifyCode,
} from './api/_lib/verification.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/auth/verification-config', async (req: Request, res: Response) => {
    await handleVerificationConfig(req, res);
  });

  app.post('/api/auth/send-verification-code', async (req: Request, res: Response) => {
    await handleSendVerificationCode(req, res);
  });

  app.post('/api/auth/verify-code', async (req: Request, res: Response) => {
    await handleVerifyCode(req, res);
  });

  const httpServer = http.createServer(app);

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      plugins: [
        {
          name: 'guard-vite-client-ws-send',
          enforce: 'post',
          transform(code, id) {
            const cleanId = id.split('?')[0].replace(/\\/g, '/');
            if (
              cleanId.endsWith('/vite/dist/client/client.mjs') ||
              cleanId.endsWith('/@vite/client')
            ) {
              const target = 'ws.send(JSON.stringify(data));';
              if (code.includes(target)) {
                return {
                  code: code.replace(
                    target,
                    'if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(data)); }'
                  ),
                  map: null,
                };
              }
            }
            return null;
          },
        },
      ],
      server: {
        middlewareMode: true,
        port: PORT,
        allowedHosts: true,
        forwardConsole: false,
        hmr: process.env.DISABLE_HMR !== 'true',
        ws: {
          server: httpServer,
        },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
