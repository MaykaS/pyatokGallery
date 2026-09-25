// HTTP integration test against a real production Next.js server and an isolated
// local Supabase protocol fixture. Run after npm run build. --serve keeps the
// fixture alive for browser QA (admin password: local-upload-test).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";

const appPort = 3100;
const storagePort = 3101;
const base = `http://127.0.0.1:${appPort}`;
const storageBase = `http://127.0.0.1:${storagePort}`;
const password = "local-upload-test";
const rows = new Map();
const objects = new Map();
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j7l8AAAAASUVORK5CYII=", "base64");
const fixture = createServer(async (req, res) => {
  try {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,PUT,OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    const url = new URL(req.url, storageBase);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const json = (value, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
    const signPrefix = "/storage/v1/object/upload/sign/artwork-images/";
    if (url.pathname.startsWith(signPrefix)) {
      const path = url.pathname.slice(signPrefix.length);
      if (req.method === "POST") return json({ url: `/object/upload/sign/artwork-images/${path}?token=local-fixture` });
      const request = new Request(url, { method: "PUT", headers: req.headers, body });
      const file = (await request.formData()).get("");
      if (objects.has(path)) return json({ message: "Already exists" }, 409);
      objects.set(path, { bytes: Buffer.from(await file.arrayBuffer()), type: file.type });
      return json({ Key: path });
    }
    const publicPrefix = "/storage/v1/object/public/artwork-images/";
    if (url.pathname.startsWith(publicPrefix)) {
      const object = objects.get(url.pathname.slice(publicPrefix.length));
      if (!object) return json({ error: "Not found" }, 404);
      const range = req.headers.range;
      res.writeHead(range ? 206 : 200, {
        "content-type": object.type,
        "content-length": range ? Math.min(32, object.bytes.length) : object.bytes.length,
        ...(range ? { "content-range": `bytes 0-31/${object.bytes.length}` } : {}),
      });
      res.end(range ? object.bytes.subarray(0, 32) : object.bytes); return;
    }
    if (url.pathname === "/storage/v1/object/artwork-images" && req.method === "DELETE") {
      for (const path of JSON.parse(body).prefixes) objects.delete(path);
      return json([]);
    }
    if (url.pathname === "/rest/v1/artworks") {
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      if (req.method === "POST") {
        const row = JSON.parse(body);
        if (rows.has(row.id)) return json({ code: "23505", message: "Duplicate" }, 409);
        row.created_at = new Date().toISOString(); rows.set(row.id, row); return json(row, 201);
      }
      if (req.method === "PATCH") {
        const row = { ...rows.get(id), ...JSON.parse(body) }; rows.set(id, row); return json(row);
      }
      if (req.method === "DELETE") { rows.delete(id); return json([]); }
      return json(id ? (rows.has(id) ? [rows.get(id)] : []) : [...rows.values()]);
    }
    return json({ error: `Unhandled fixture endpoint ${url.pathname}` }, 404);
  } catch (error) { res.writeHead(500); res.end(error.message); }
});
await new Promise((resolve) => fixture.listen(storagePort, "127.0.0.1", resolve));
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(appPort)], {
  windowsHide: true,
  env: { ...process.env, ADMIN_PASSWORD: password, NEXT_PUBLIC_SUPABASE_URL: storageBase, NEXT_PUBLIC_SUPABASE_ANON_KEY: "local-fixture", SUPABASE_SERVICE_ROLE_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
next.stdout.on("data", (chunk) => { output += chunk; });
next.stderr.on("data", (chunk) => { output += chunk; });
const cleanup = () => { next.kill(); fixture.close(); };
process.on("SIGINT", () => { cleanup(); process.exit(0); });
process.on("SIGTERM", () => { cleanup(); process.exit(0); });

try {
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(base + "/admin")).ok) break; } catch {}
    if (attempt > 40) throw new Error("Next.js did not start: " + output);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const cookie = "pyatok-admin-session=" + createHash("sha256").update(`pyatok-admin:${password}`).digest("hex");
  const request = (path, options = {}) => fetch(base + path, { ...options, headers: { ...options.headers, cookie } });
  assert.equal((await fetch(base + "/api/admin/uploads", { method: "POST", body: "{}" })).status, 401);
  const bytes = Buffer.concat([png, Buffer.alloc(8_000_000 - png.length)]);
  const signed = await request("/api/admin/uploads", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ size: bytes.length, type: "image/png" }),
  });
  assert.equal(signed.status, 200, await signed.clone().text());
  const { signedUrl, uploadReceipt } = await signed.json();
  const upload = new FormData(); upload.set("", new File([bytes], "large.png", { type: "image/png" }));
  assert.equal((await fetch(signedUrl, { method: "PUT", body: upload })).status, 200);
  const form = new FormData();
  for (const [key, value] of Object.entries({ title: "Local upload test", medium: "Painting", year: "2026", uploadReceipt })) form.set(key, value);
  const saved = await request("/api/admin/artworks", { method: "POST", body: form });
  assert.equal(saved.status, 200, await saved.clone().text());
  const { artwork } = await saved.json();
  assert.equal(objects.size, 1);
  const retry = await request("/api/admin/artworks", { method: "POST", body: form });
  assert.equal(retry.status, 200); assert.equal(rows.size, 1);
  const edit = new FormData();
  for (const [key, value] of Object.entries({ title: "Edited locally", medium: "Painting", year: "2025" })) edit.set(key, value);
  assert.equal((await request(`/api/admin/artworks/${artwork.id}`, { method: "PATCH", body: edit })).status, 200);
  assert.equal(rows.get(artwork.id).image_url, artwork.image_url);
  assert.equal((await request("/admin/dashboard")).status, 200);
  assert.equal((await fetch(base + "/")).status, 200);
  const malformed = await request("/api/admin/artworks", { method: "POST", headers: { "content-type": "multipart/form-data; boundary=x" }, body: "broken" });
  assert.equal(malformed.status, 400); assert.ok((await malformed.json()).error);
  assert.equal((await request(`/api/admin/artworks/${artwork.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await request(`/api/admin/artworks/${artwork.id}`, { method: "DELETE" })).status, 200);
  assert.equal(rows.size, 0); assert.equal(objects.size, 0);
  console.log("HTTP smoke passed: auth, signed 8 MB upload, save, duplicate retry, edit, gallery, admin, malformed request, delete/retry.");
  if (process.argv.includes("--serve")) {
    objects.set("preview.png", { bytes: png, type: "image/png" });
    const id = "11111111-1111-4111-8111-111111111111";
    rows.set(id, { id, title: "Local preview fixture", medium: "Painting", year: 2026, description: null, dimensions: null, created_at: new Date().toISOString(), image_url: storageBase + "/storage/v1/object/public/artwork-images/preview.png" });
    console.log(`Browser fixture: ${base}/admin (password: ${password})`);
  } else cleanup();
} catch (error) {
  console.error(error, output); cleanup(); process.exitCode = 1;
}
