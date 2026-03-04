import express from 'express';
import employeesRouter from './routes/employees';
import rulesRouter from './routes/rules';
import eventsRouter from './routes/events';

export function createApp() {
  const app = express();

  app.use(express.json());

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  app.use('/employees', employeesRouter);
  app.use('/rules', rulesRouter);
  app.use('/events', eventsRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      console.error(err);
      res.status(500).json({ error: 'Internal server error' });
    },
  );

  return app;
}
