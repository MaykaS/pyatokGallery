import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function compile(source) {
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
}

// Exercise production functions with isolated in-memory storage/database and HTTP.
// No live services or admin credentials are used.
function harness() {
  const rows = new Map();
  const objects = new Map();
  const requests = [];
  const warnings = [];
  const state = { auth: true, dbError: false, cleanupError: false, decodeError: false, clock: Date.now() };
  class Clock extends Date { static now() { return state.clock; } }
  const storage = {
    createSignedUploadUrl: async (path, options) => {
      assert.equal(options.upsert, false);
      return { data: { signedUrl: `https://storage.test/upload/${path}` }, error: null };
    },
    getPublicUrl: (path) => ({ data: { publicUrl: `https://storage.test/storage/v1/object/public/artwork-images/${path}` } }),
    remove: async (paths) => {
      if (state.cleanupError) return { error: new Error("Storage offline") };
      for (const path of paths) objects.delete(path);
      return { error: null };
    },
  };
  const supabase = {
    storage: { from: () => storage },
    from: () => {
      let operation = "read", id, values;
      const query = {
        select() { return query; },
        eq(_key, value) { id = value; return query; },
        insert(value) { operation = "insert"; values = value; id = value.id; return query; },
        update(value) { operation = "update"; values = value; return query; },
        delete() { operation = "delete"; return query; },
        maybeSingle: async () => ({ data: rows.get(id) ?? null, error: null }),
        single: async () => {
          if (state.dbError) return { data: null, error: { message: "Database offline" } };
          if (operation === "insert" && rows.has(id)) return { error: { code: "23505", message: "Duplicate" } };
          rows.set(id, { ...rows.get(id), ...values, id });
          return { data: rows.get(id), error: null };
        },
        then(resolve) {
          assert.equal(operation, "delete");
          if (!state.dbError) rows.delete(id);
          resolve({ error: state.dbError ? { message: "Database offline" } : null });
        },
      };
      return query;
    },
  };
  const cache = new Map();
  const fetchMock = async (url, options = {}) => {
    requests.push({ url, ...options });
    if (url === "/api/admin/uploads") {
      return load("app/api/admin/uploads/route.ts").POST(new Request("http://localhost" + url, options));
    }
    if (url.startsWith("https://storage.test/upload/")) {
      assert.equal(options.method, "PUT");
      const file = options.body.get("");
      objects.set(url.slice("https://storage.test/upload/".length), file);
      return Response.json({ Key: "uploaded" });
    }
    if (url.startsWith("https://storage.test/storage/v1/object/public/artwork-images/")) {
      const file = objects.get(url.split("/artwork-images/")[1]);
      if (!file) return new Response("Missing", { status: 404 });
      return new Response(await file.slice(0, 32).arrayBuffer(), {
        status: 206, headers: { "content-type": file.type, "content-range": `bytes 0-31/${file.size}` },
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const overrides = {
    "@/lib/supabase": { getSupabaseServerClient: () => supabase },
    "@/lib/auth": { ensureAdminRequest: async () => state.auth ? null : Response.json({ error: "Unauthorized" }, { status: 401 }) },
    "next/cache": { revalidatePath() {} },
    "next/server": { NextResponse: { json: Response.json } },
    "next/headers": { cookies: async () => ({ get: () => null }) },
  };
  const globals = {
    Buffer, Blob, File, FormData, URL, Uint8Array, AbortSignal, Error, TypeError,
    Date: Clock, fetch: fetchMock,
    process: { env: { ADMIN_PASSWORD: "isolated-test-secret" } },
    console: { error: (...args) => warnings.push(args) },
    Image: class {
      naturalWidth = 10; naturalHeight = 10;
      set src(_url) { queueMicrotask(() => state.decodeError ? this.onerror() : this.onload()); }
    },
  };
  function load(path) {
    if (cache.has(path)) return cache.get(path);
    const exports = {};
    cache.set(path, exports);
    vm.runInNewContext(compile(readFileSync(path, "utf8")), {
      ...globals, exports,
      require(name) {
        if (name in overrides) return overrides[name];
        if (name.startsWith("node:")) return require(name);
        if (name.startsWith("@/")) return load(name.slice(2) + ".ts");
        throw new Error(`Unexpected dependency: ${name}`);
      },
    });
    return exports;
  }
  return { load, state, rows, objects, requests, warnings, globals, fetchMock };
}

function image(bytes = 8_000_000) {
  const data = new Uint8Array(bytes);
  data.set([0xff, 0xd8, 0xff, 0xe0]);
  return new File([data], "large.jpg", { type: "image/jpeg", lastModified: 1 });
}
function details(receipt) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ title: "Painting", medium: "Oil", year: "2026", ...(receipt ? { uploadReceipt: receipt } : {}) })) form.set(key, value);
  return form;
}
async function upload(h, artworkId, bytes) {
  const t = h.load("lib/i18n.ts").getLocaleDictionary("en");
  return h.load("lib/admin-upload-client.ts").uploadArtworkImage(image(bytes), artworkId, t);
}

test("8 MB upload sends bytes only to storage and creates a verified artwork", async () => {
  const h = harness();
  const receipt = await upload(h);
  const api = h.load("app/api/admin/artworks/route.ts");
  const form = details(receipt);
  const request = new Request("http://localhost/api/admin/artworks", { method: "POST", body: form });
  assert.ok((await request.clone().arrayBuffer()).byteLength < 2000);
  const response = await api.POST(request);
  assert.equal(response.status, 200);
  assert.equal(h.rows.size, 1);
  assert.equal([...h.objects.values()][0].size, 8_000_000);
  const signing = h.requests.find((r) => r.url === "/api/admin/uploads");
  assert.ok(signing.body.length < 200);
});

test("lost save response retry returns same artwork without a duplicate", async () => {
  const h = harness(); const receipt = await upload(h);
  const api = h.load("lib/artworks.ts");
  const first = await api.createArtwork(details(receipt));
  const second = await api.createArtwork(details(receipt));
  assert.equal(first.id, second.id); assert.equal(h.rows.size, 1);
});

test("database failure preserves uploaded file for a successful retry", async () => {
  const h = harness(); const receipt = await upload(h);
  const api = h.load("lib/artworks.ts");
  h.state.dbError = true;
  await assert.rejects(api.createArtwork(details(receipt)), /Database offline/);
  assert.equal(h.objects.size, 1);
  h.state.dbError = false;
  await api.createArtwork(details(receipt)); assert.equal(h.rows.size, 1);
});

test("edit without image preserves original; image replacement survives cleanup failure", async () => {
  const h = harness(); const api = h.load("lib/artworks.ts");
  const first = await api.createArtwork(details(await upload(h)));
  const edit = details(); edit.set("title", "New title");
  assert.equal((await api.updateArtwork(first.id, edit)).image_url, first.image_url);
  const receipt = await upload(h, first.id);
  h.state.cleanupError = true;
  const saved = await api.updateArtwork(first.id, details(receipt));
  assert.notEqual(saved.image_url, first.image_url); assert.equal(h.warnings.length, 1);
});

test("delete succeeds despite cleanup failure and can be retried", async () => {
  const h = harness(); const api = h.load("lib/artworks.ts");
  const row = await api.createArtwork(details(await upload(h)));
  h.state.cleanupError = true;
  await api.deleteArtworkById(row.id); await api.deleteArtworkById(row.id);
  assert.equal(h.rows.size, 0); assert.equal(h.warnings.length, 1);
});

test("receipts reject tampering, expiry, and attachment to a different artwork", async () => {
  const h = harness(); const receipt = await upload(h);
  const api = h.load("lib/artwork-upload.ts");
  assert.throws(() => api.readUploadReceipt("x" + receipt), /Invalid/);
  assert.throws(() => api.readUploadReceipt(receipt, "different-id"), /different artwork/);
  h.state.clock += 2 * 60 * 60 * 1000 + 1;
  assert.throws(() => api.readUploadReceipt(receipt), /expired/);
});

test("server refuses missing, wrong-size, wrong-type, and disguised non-image objects", async () => {
  const h = harness(); const token = await upload(h);
  const api = h.load("lib/artwork-upload.ts"); const receipt = api.readUploadReceipt(token);
  h.objects.delete(receipt.path);
  await assert.rejects(api.verifyUploadedImage(receipt), /incomplete/);
  h.objects.set(receipt.path, image(50));
  await assert.rejects(api.verifyUploadedImage(receipt), /does not match/);
  h.objects.set(receipt.path, new File([new Uint8Array(receipt.size)], "bad.txt", { type: "text/plain" }));
  await assert.rejects(api.verifyUploadedImage(receipt), /does not match/);
  h.objects.set(receipt.path, new File([new Uint8Array(receipt.size)], "bad.jpg", { type: "image/jpeg" }));
  await assert.rejects(api.verifyUploadedImage(receipt), /not a valid/);
});

test("invalid formats, empty/oversized files, and corrupt images fail before network", async () => {
  const h = harness(); const policy = h.load("lib/image-upload-policy.ts");
  for (const [size, type] of [[0, "image/jpeg"], [policy.MAX_IMAGE_BYTES + 1, "image/jpeg"], [100, "image/heic"], [100, "image/svg+xml"], [100, "text/plain"]]) {
    assert.throws(() => policy.validateImageMetadata(size, type));
  }
  policy.validateImageMetadata(policy.MAX_IMAGE_BYTES, "image/jpeg");
  h.state.decodeError = true;
  await assert.rejects(upload(h), /not a valid/); assert.equal(h.requests.length, 0);
});

test("POST/PATCH malformed multipart and malformed signing JSON return JSON errors", async () => {
  const h = harness();
  for (const [path, method] of [["app/api/admin/artworks/route.ts", "POST"], ["app/api/admin/artworks/[id]/route.ts", "PATCH"]]) {
    const response = await h.load(path)[method](new Request("http://localhost/test", {
      method, headers: { "content-type": "multipart/form-data; boundary=missing" }, body: "truncated",
    }), { params: Promise.resolve({ id: "test" }) });
    assert.equal(response.status, 400); assert.ok((await response.json()).error);
  }
  const response = await h.load("app/api/admin/uploads/route.ts").POST(new Request("http://localhost/test", { method: "POST", body: "{" }));
  assert.equal(response.status, 400);
});

test("all mutation endpoints require authentication before parsing input", async () => {
  const h = harness(); h.state.auth = false;
  for (const [path, method] of [["app/api/admin/uploads/route.ts", "POST"], ["app/api/admin/artworks/route.ts", "POST"], ["app/api/admin/artworks/[id]/route.ts", "PATCH"], ["app/api/admin/artworks/[id]/route.ts", "DELETE"]]) {
    const response = await h.load(path)[method]({}, {});
    assert.equal(response.status, 401);
  }
});

test("previews use working originals instead of disabled transformations", () => {
  const h = harness(); const url = "https://storage.test/storage/v1/object/public/artwork-images/test.jpg";
  assert.equal(h.load("lib/storage-image.ts").getAdminPreviewUrl(url), url);
});

// Extract the actual React event handler to test state restoration without a DOM.
function submitHandler(h, fetchMock, editingArtwork = { id: "existing" }, overrides = {}) {
  const source = ts.createSourceFile("dashboard.tsx", readFileSync("components/admin-dashboard.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "handleSubmit") handler = node.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source); assert.ok(handler);
  const state = { error: "", submitting: false, reset: false, items: [] };
  const t = h.load("lib/i18n.ts").getLocaleDictionary("en");
  const submit = vm.runInNewContext(compile(handler) + "\nhandleSubmit", {
    ...h.globals, ...h.load("lib/admin-upload-client.ts"), t, editingArtwork,
    busyRef: { current: false }, pendingUpload: { current: null }, fetch: fetchMock,
    setError: (v) => { state.error = v; }, setStatusMessage() {},
    setIsSubmitting: (v) => { state.submitting = v; }, setEditingArtworkId() {},
    setArtworkItems: (update) => { state.items = update(state.items); },
    formRef: { current: { reset: () => { state.reset = true; } } },
    ...overrides,
  });
  return { submit, state };
}

for (const [label, fetchMock] of [
  ["plain-text 413", async () => new Response("FUNCTION_PAYLOAD_TOO_LARGE", { status: 413 })],
  ["HTML 502", async () => new Response("<html>Bad gateway</html>", { status: 502 })],
  ["network interruption", async () => { throw new TypeError("Failed to fetch"); }],
  ["expired login", async () => Response.json({ error: "Unauthorized" }, { status: 401 })],
  ["malformed success", async () => Response.json(null)],
]) {
  test(`save recovers from ${label} and preserves form`, async () => {
    const { submit, state } = submitHandler(harness(), fetchMock);
    await submit(details());
    assert.equal(state.submitting, false); assert.ok(state.error); assert.equal(state.reset, false);
  });
}

test("UI retry reuses uploaded image and never sends file bytes to artwork endpoint", async () => {
  const h = harness(); let calls = 0;
  const { submit, state } = submitHandler(h, async (_url, options) => {
    assert.equal(options.body.has("image"), false);
    assert.ok(options.body.get("uploadReceipt"));
    if (++calls === 1) throw new TypeError("Lost response");
    return Response.json({ artwork: { id: "saved" } });
  }, null);
  for (let i = 0; i < 2; i++) { const form = details(); form.set("image", image()); await submit(form); }
  assert.equal(h.requests.filter((r) => r.method === "PUT").length, 1);
  assert.equal(state.reset, true); assert.equal(state.submitting, false);
});

test("rotating an existing image uploads the result and reuses it on save retry", async () => {
  const h = harness(); let rotations = 0; let saves = 0;
  const artwork = { id: "11111111-1111-4111-8111-111111111111", image_url: "https://storage.test/original.jpg" };
  const { submit, state } = submitHandler(h, async (_url, options) => {
    assert.equal(options.body.has("image"), false);
    assert.equal(options.body.has("rotation"), false);
    assert.ok(options.body.get("uploadReceipt"));
    if (++saves === 1) throw new TypeError("Lost response");
    return Response.json({ artwork });
  }, artwork, {
    rotateImage: async (source, angle) => {
      assert.equal(source, artwork.image_url); assert.equal(angle, 90);
      rotations++; return image();
    },
  });
  for (let i = 0; i < 2; i++) {
    const form = details(); form.set("rotation", "90"); await submit(form);
  }
  assert.equal(rotations, 1); assert.equal(saves, 2); assert.equal(state.reset, true);
});

test("rotation failure preserves the form and never saves metadata", async () => {
  const { submit, state } = submitHandler(harness(), async () => { throw new Error("Must not save"); },
    { id: "existing", image_url: "https://storage.test/original.jpg" },
    { rotateImage: async () => { throw new Error("Could not rotate"); } });
  const form = details(); form.set("rotation", "270"); await submit(form);
  assert.equal(state.error, "Could not rotate"); assert.equal(state.reset, false); assert.equal(state.submitting, false);
});

for (const angle of [90, 180, 270]) {
  test(`rotation by ${angle} exports full-resolution PNG with correct canvas dimensions`, async () => {
    const h = harness(); let dimensions; let radians; let draw;
    h.globals.document = { createElement: () => {
      const canvas = {
        width: 0, height: 0,
        getContext: () => ({ translate() {}, rotate: (value) => { radians = value; }, drawImage: (...args) => { draw = args.slice(1); } }),
        toBlob: (callback, type) => {
          dimensions = [canvas.width, canvas.height];
          assert.equal(type, "image/png");
          callback(new Blob(["test-output"], { type }));
        },
      }; return canvas;
    } };
    h.globals.Image = class {
      naturalWidth = 1200; naturalHeight = 800;
      set src(_value) { queueMicrotask(() => this.onload()); }
    };
    const result = await h.load("lib/rotate-image.ts").rotateImage(image(100), angle, "Rotation failed");
    assert.deepEqual(dimensions, angle === 180 ? [1200, 800] : [800, 1200]);
    assert.equal(radians, angle * Math.PI / 180); assert.deepEqual(draw, [-600, -400]);
    assert.equal(result.type, "image/png");
  });
}
