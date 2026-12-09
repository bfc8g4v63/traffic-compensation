import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const assets = {
  '/drive.js': 'text/javascript; charset=utf-8',
  '/index.html': 'text/html; charset=utf-8',
  '/favicon.ico': 'image/x-icon',
  '/style.css': 'text/css; charset=utf-8',
  '/app.js': 'text/javascript; charset=utf-8',
  '/model.js': 'text/javascript; charset=utf-8',
  '/report.js': 'text/javascript; charset=utf-8',
  '/attachments.js': 'text/javascript; charset=utf-8',
};

export async function serve(port = 0) {
  const server = createServer(async (request, response) => {
    const path = request.url === '/' ? '/index.html' : request.url;
    if (!Object.hasOwn(assets, path)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(new URL(`../docs${path}`, import.meta.url));
      response.writeHead(200, { 'Content-Type': assets[path], 'Cache-Control': 'no-store' }).end(body);
    } catch {
      response.writeHead(500).end();
    }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log((await serve(Number(process.argv[2]) || 0)).url);
}
