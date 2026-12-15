// Samo ako hosting NIJE Vercel (VPS, Render, Railway, cPanel Node...): node server.js
// Služi index.html i /api/find. Treba Node 18+. Port: process.env.PORT || 3000
const http = require("http"), fs = require("fs"), path = require("path");
const find = require("./api/find.js");
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/api/find") { req.query = Object.fromEntries(u.searchParams); return find(req, res); }
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(fs.readFileSync(path.join(__dirname, "index.html")));
}).listen(process.env.PORT || 3000);
