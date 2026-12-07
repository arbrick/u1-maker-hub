// A stand-in for the MakerWorld endpoints the Hub uses: search, design, download link and file.
// Usage: node scripts/mock-makerworld.mjs [port], then run the Hub with MAKERWORLD_API_BASE and
// MAKERWORLD_CDN_BASE pointing here. MOCK_3MF names a 3MF to serve instead of the built-in cube.
import fs from "node:fs";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { crc32 } from "node:zlib";

/** An uncompressed zip, so the script needs no dependencies. */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const file = Buffer.from(name);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x21, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(file.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), common, file, data]);
    const entry = Buffer.alloc(46);
    entry.write("PK\x01\x02");
    entry.writeUInt16LE(20, 4);
    common.copy(entry, 6);
    entry.writeUInt32LE(offset, 42);
    locals.push(local);
    central.push(entry, file);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06");
  end.writeUInt16LE(locals.length, 8);
  end.writeUInt16LE(locals.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function cube3mf() {
  const vertices = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<vertex x="${i & 1 ? 20 : 0}" y="${i & 2 ? 20 : 0}" z="${i & 4 ? 20 : 0}"/>`);
  const triangles = ["023", "031", "457", "476", "015", "054", "264", "237", "046", "062", "137", "175"].map(
    ([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`,
  );
  const xml = '<?xml version="1.0" encoding="UTF-8"?>';
  const rels = "http://schemas.openxmlformats.org/package/2006";
  return zip({
    "[Content_Types].xml": `${xml}<Types xmlns="${rels}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`,
    "_rels/.rels": `${xml}<Relationships xmlns="${rels}/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`,
    "3D/3dmodel.model": `${xml}<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices>${vertices.join("")}</vertices><triangles>${triangles.join("")}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`,
  });
}

export function createMockMakerWorld({ file = process.env.MOCK_3MF ? fs.readFileSync(process.env.MOCK_3MF) : cube3mf() } = {}) {
  const design = (id) => ({
    id,
    title: "Mock Calibration Cube",
    cover: "",
    designCreator: { name: "Mock Maker", avatar: "" },
    license: "CC0",
    defaultInstanceId: id + 1,
    instances: [{ id: id + 1, title: "0.2 mm", isDefault: true, instanceFilaments: [{ type: "PLA", color: "#FFFFFF", usedG: "5" }] }],
  });
  return http.createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://mock");
    const json = (body, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let m;
    if (pathname === "/v1/search-service/select/design2") return json({ total: 1, hits: [design(1000)] });
    if ((m = /^\/v1\/design-service\/design\/(\d+)$/.exec(pathname))) return json(design(Number(m[1])));
    if (pathname === "/v1/user-service/my/profile") return json({ uid: 1, name: "Mock Maker" });
    if ((m = /^\/v1\/design-service\/instance\/(\d+)\/f3mf$/.exec(pathname))) {
      if (!req.headers.authorization) return json({ error: "Please log in." }, 403);
      const base = process.env.MAKERWORLD_CDN_BASE || process.env.MAKERWORLD_API_BASE || `http://${req.headers.host}`;
      return json({ name: "mock-cube.3mf", url: `${new URL(base).origin}/cdn/${m[1]}.3mf` });
    }
    if (/^\/cdn\/\d+\.3mf$/.test(pathname)) {
      res.writeHead(200, { "Content-Type": "model/3mf", "Content-Length": file.length });
      return res.end(file);
    }
    json({ error: "Not found" }, 404);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] ?? process.env.PORT ?? 7600);
  createMockMakerWorld().listen(port, () => console.log(`mock MakerWorld on http://localhost:${port}`));
}
