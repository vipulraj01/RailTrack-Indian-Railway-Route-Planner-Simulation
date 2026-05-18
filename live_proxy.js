// Minimal CORS proxy for RailRadar live train API
const http = require('http');
const https = require('https');

const PORT = 8081;
const API_URL = 'https://api.railradar.in/api/v1/trains/live-map?apiKey=YOUR_RAILRADAR_API_KEY';

const server = http.createServer((req, res) => {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.url === '/api/live-trains') {
    https.get(API_URL, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (apiRes) => {
      let data = '';
      apiRes.on('data', chunk => data += chunk);
      apiRes.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(data);
      });
    }).on('error', (err) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    });
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`🚆 Live train proxy running on http://localhost:${PORT}/api/live-trains`);
});
