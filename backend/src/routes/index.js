import { Router } from 'express';

export const readinessTimeoutMs = 3000;

export function createHealthRoutes(db, { readinessTimeoutMs: deadlineMs = readinessTimeoutMs, onReadinessFailure } = {}) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ success: true, message: 'API is running' });
  });

  router.get('/ready', async (_req, res) => {
    let timeout;
    const deadlineError = new Error('READINESS_TIMEOUT');
    try {
      await Promise.race([
        db.$queryRaw`SELECT 1`,
        new Promise((_, reject) => { timeout = setTimeout(() => reject(deadlineError), deadlineMs); }),
      ]);
      res.json({ success: true, message: 'API is ready' });
    } catch (error) {
      onReadinessFailure?.(error, { deadlineExceeded: error === deadlineError });
      res.status(503).json({ success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'Service unavailable' } });
    } finally {
      clearTimeout(timeout);
    }
  });

  return router;
}
