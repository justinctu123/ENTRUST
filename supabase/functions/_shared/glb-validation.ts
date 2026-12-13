const MAX_GLB_BYTES = 5 * 1024 * 1024;
const MAX_TRIANGLES = 50_000;
const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;

export function inspectGlb(buffer: ArrayBuffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 20 || buffer.byteLength > MAX_GLB_BYTES) {
    throw new Error("GLB 檔案必須介於 20 bytes 至 5 MB。");
  }

  const view = new DataView(buffer);
  if (
    view.getUint32(0, true) !== GLB_MAGIC ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== buffer.byteLength
  ) {
    throw new Error("檔案不是有效的 GLB 2.0。");
  }

  let offset = 12;
  let document = null;
  while (offset + 8 <= buffer.byteLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLength;
    if (chunkEnd > buffer.byteLength) throw new Error("GLB 區塊長度不正確。");

    if (chunkType === JSON_CHUNK) {
      try {
        const json = new TextDecoder().decode(new Uint8Array(buffer, chunkStart, chunkLength)).replace(/\0+$/u, "").trim();
        document = JSON.parse(json);
      } catch {
        throw new Error("GLB 模型描述資料無法讀取。");
      }
      break;
    }
    offset = chunkEnd;
  }

  if (!document || !Array.isArray(document.meshes) || !Array.isArray(document.accessors)) {
    throw new Error("GLB 缺少可用的模型資料。");
  }

  let primitiveCount = 0;
  let triangleCount = 0;
  for (const mesh of document.meshes) {
    if (!Array.isArray(mesh.primitives)) throw new Error("GLB 模型幾何資料不正確。");
    for (const primitive of mesh.primitives) {
      primitiveCount += 1;
      if (
        !primitive.attributes ||
        !Number.isInteger(primitive.attributes.POSITION) ||
        !Number.isInteger(primitive.attributes.TEXCOORD_0)
      ) {
        throw new Error("每個模型表面都必須包含 UV 座標。");
      }

      const position = document.accessors[primitive.attributes.POSITION];
      const uv = document.accessors[primitive.attributes.TEXCOORD_0];
      const indexAccessor = primitive.indices === undefined ? null : document.accessors[primitive.indices];
      if (
        !position ||
        position.type !== "VEC3" ||
        !uv ||
        uv.type !== "VEC2" ||
        uv.count < position.count ||
        (primitive.indices !== undefined && !indexAccessor)
      ) {
        throw new Error("GLB 幾何索引不正確。");
      }
      const vertexCount = indexAccessor?.count ?? position.count;
      if (!Number.isInteger(vertexCount) || vertexCount < 3) {
        throw new Error("GLB 幾何資料沒有有效的三角面。");
      }

      const mode = primitive.mode ?? 4;
      if (mode === 4) triangleCount += Math.floor(vertexCount / 3);
      else if (mode === 5 || mode === 6) triangleCount += Math.max(0, vertexCount - 2);
      else throw new Error("GLB 僅接受三角面模型。");
    }
  }

  if (!primitiveCount) throw new Error("GLB 不含可繪製的模型表面。");
  if (triangleCount > MAX_TRIANGLES) throw new Error("模型超過 50,000 個三角面。");
  return { triangleCount, primitiveCount };
}
