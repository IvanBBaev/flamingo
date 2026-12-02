// Test fixture for launchRecipe: a tiny loopback server whose /health answers 503 until it is
// ready and 200 afterwards, like an engine that is still loading its model.
//
//   node health-server.mjs --port N [--ready-after-ms MS] [--never-ready] [--exit-code N]
//   node health-server.mjs --version
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    port: { type: 'string' },
    'ready-after-ms': { type: 'string', default: '300' },
    'never-ready': { type: 'boolean', default: false },
    'exit-code': { type: 'string' },
    version: { type: 'boolean', default: false },
  },
});

if (values.version) {
  console.error('fake-health version 9.8.7 (fixture)');
  process.exit(0);
}
if (values['exit-code'] !== undefined) {
  console.error('fixture: exiting early on purpose');
  process.exit(Number(values['exit-code']));
}

const readyAt = Date.now() + Number(values['ready-after-ms']);
let notReadyAnswers = 0;

const server = createServer((request, response) => {
  if (request.url === '/health') {
    const ready = !values['never-ready'] && Date.now() >= readyAt;
    if (!ready) notReadyAnswers += 1;
    response.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: ready ? 'ok' : 'loading' }));
    return;
  }
  if (request.url === '/fixture/stats') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ notReadyAnswers }));
    return;
  }
  response.writeHead(404);
  response.end();
});

server.listen(Number(values.port), '127.0.0.1');

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  server.closeAllConnections();
});
