import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';
import { seedDemo } from './demo.js';
import { startScheduler } from './scheduler.js';
seedDemo();
const server = createApp().listen(config.port, config.host, () => {
  console.log(
    `DS Balance running at http://${config.host}:${config.port}${config.demo ? ' (DEMO MODE)' : ''}`,
  );
});
const stopScheduler = startScheduler();
function stop(): void {
  stopScheduler();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  const timeout = setTimeout(() => process.exit(1), 10000);
  timeout.unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
