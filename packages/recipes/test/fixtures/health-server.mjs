// Test fixture for launchRecipe: a tiny loopback server whose /health answers 503 until it is
// ready and 200 afterwards, like an engine that is still loading its model.
//
//   node health-server.mjs --port N [--model PATH] [--ready-after-ms MS] [--min-not-ready N]
//     [--never-ready] [--exit-code N] [--noise]
// `--min-not-ready N` keeps /health at 503 until it has answered 503 N times, however late the
// first probe comes.
// `--model` is ignored. `--noise` writes to stdout and more than 4 KiB to stderr once healthy.
//   node health-server.mjs --version
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    port: { type: 'string' },
    model: { type: 'string' },
    noise: { type: 'boolean', default: false },
    'ready-after-ms': { type: 'string', default: '300' },
    'min-not-ready': { type: 'string', default: '0' },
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
const minNotReady = Number(values['min-not-ready']);
let notReadyAnswers = 0;

const server = createServer((request, response) => {
  if (request.url === '/health') {
    const ready = !values['never-ready'] && Date.now() >= readyAt && notReadyAnswers >= minNotReady;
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
if (values.noise) {
  process.stdout.write('stdout line\n');
  // 2 bytes per letter and an ending of 11 bytes, so a 4 KiB cut falls inside a character.
  process.stderr.write(`first line\n${'\u00e9'.repeat(4_000)}\nlast line.`);
}

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  server.closeAllConnections();
});
