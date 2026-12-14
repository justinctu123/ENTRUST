import { mock, test } from "node:test";
import assert from "node:assert/strict";

const modelId = "00000000-0000-4000-8000-000000000001";
const assetPath = `uploads/${modelId}.glb`;
let modelShape = "angular";
let savedModel;
let savedStone;
let handler;

globalThis.Deno = {
  env: { get: (name) => name === "SITE_ORIGIN" ? "http://localhost" : "test" },
  serve: (callback) => { handler = callback; },
};

const admin = {
  auth: { getUser: async () => ({ data: { user: { id: modelId } } }) },
  storage: {
    from: () => ({
      download: async () => ({ data: new Blob(["model"]) }),
      upload: async () => ({ error: null }),
    }),
  },
  from(table) {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => table === "users"
        ? { data: { role_key: "creator", is_active: true } }
        : { data: { id: modelId, is_active: true, shape_key: modelShape } },
      insert: (value) => {
        if (table === "stone_models") savedModel = value;
        if (table === "stones") savedStone = value;
        return query;
      },
      update: (value) => { savedModel = value; return query; },
      single: async () => ({
        data: table === "stones"
          ? { id: modelId, title: "Test", completed_at: "2026-01-01", gallery_visibility: "public" }
          : { id: modelId, ...savedModel },
      }),
    };
    return query;
  },
};

mock.module(new URL("../supabase/functions/_shared/admin.ts", import.meta.url).href, {
  namedExports: { createAdminClient: () => admin },
});
mock.module(new URL("../supabase/functions/_shared/glb-validation.ts", import.meta.url).href, {
  namedExports: { inspectGlb: () => ({ triangleCount: 1 }) },
});
mock.module(new URL("../supabase/functions/_shared/rate-limit.ts", import.meta.url).href, {
  namedExports: { consumeRateLimit: async () => ({ allowed: true, unavailable: false }) },
});

async function post(body) {
  const response = await handler(new Request("http://localhost/function", {
    method: "POST",
    headers: {
      origin: "http://localhost",
      authorization: "Bearer test",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

await import("../supabase/functions/manage-stone-model/index.ts");
const manageModel = handler;
await import("../supabase/functions/complete-deposit/index.ts");
const completeDeposit = handler;

test("model registration and edits validate and save the selected shape", async () => {
  handler = manageModel;
  let result = await post({ operation: "register", modelName: "石頭", assetPath, shapeKey: "flat" });
  assert.equal(result.status, 201);
  assert.equal(savedModel.shape_key, "flat");

  result = await post({ operation: "register", modelName: "石頭", assetPath, shapeKey: "invalid" });
  assert.equal(result.status, 400);

  result = await post({ operation: "update", modelId, modelName: "石頭", shapeKey: "angular" });
  assert.equal(result.status, 200);
  assert.equal(savedModel.shape_key, "angular");

  result = await post({ operation: "update", modelId, modelName: "石頭", shapeKey: "" });
  assert.equal(result.status, 400);

  result = await post({ operation: "register", modelName: "石頭", assetPath });
  assert.equal(result.status, 201);
  assert.equal(savedModel.shape_key, "smooth");
});

test("new deposits use the current model shape, not a stale client shape", async () => {
  handler = completeDeposit;
  const body = {
    shapeKey: "smooth",
    materialKey: "river",
    modelId,
    imageType: "image/png",
    imageBase64: "iVBORw0KGgo=",
    title: "Test",
  };
  let result = await post(body);
  assert.equal(result.status, 201);
  assert.equal(savedStone.shape_key, "angular");

  modelShape = "flat";
  result = await post(body);
  assert.equal(result.status, 201);
  assert.equal(savedStone.shape_key, "flat");

  modelShape = "invalid";
  result = await post(body);
  assert.equal(result.status, 503);
  assert.equal(savedStone.shape_key, "flat");
});
