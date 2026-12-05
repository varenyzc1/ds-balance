// GitHub Pages demo, admin app: mock API first, then the real admin app (signed in as the demo admin).
import './mock';
import { mountDemoBar } from './bar';

mountDemoBar('admin', () => location.reload());
await import('../src/main');
