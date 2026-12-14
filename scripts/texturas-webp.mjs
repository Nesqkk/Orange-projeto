// Troca as texturas PNG grandes de um .glb por WebP (extensão EXT_texture_webp do glTF), sem mexer na geometria.
// Ferramenta manual (não roda no build): use depois de exportar um modelo novo do Blender.
//
//   node scripts/texturas-webp.mjs public/garrafa-orange.glb [--qualidade 0.9] [--largura 2048] [--saida arquivo.glb]
//
// --largura: reduz a textura para no máximo essa largura (mantém a proporção). Sem ela, mantém o tamanho.
// Sem --saida, sobrescreve o .glb de entrada (o original fica no git).
// A codificação usa o Chrome instalado (canvas -> image/webp), então não precisa de nenhuma biblioteca.
// Caminho do Chrome: variável CHROME, ou o padrão do Windows.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const entrada = args.find((a) => !a.startsWith("--") && !/^\d/.test(a));
const opcao = (nome, padrao) => { const i = args.indexOf(`--${nome}`); return i >= 0 ? args[i + 1] : padrao; };
const qualidade = Number(opcao("qualidade", "0.9"));
const largura = Number(opcao("largura", "0")) || 0;
const saida = opcao("saida", entrada);
const MINIMO = 16 * 1024;   // PNG pequeno (ex.: o inox de 3 KB) não vale a troca
if (!entrada) { console.error("uso: node scripts/texturas-webp.mjs arquivo.glb [--qualidade 0.9] [--largura 2048] [--saida x.glb]"); process.exit(1); }

// ---------- lê o GLB: cabeçalho, JSON e BIN
const glb = readFileSync(entrada);
if (glb.readUInt32LE(0) !== 0x46546c67) throw new Error("não é um .glb");
const lenJson = glb.readUInt32LE(12);
const json = JSON.parse(glb.subarray(20, 20 + lenJson).toString("utf8"));
const bin = glb.subarray(20 + lenJson + 8, 20 + lenJson + 8 + glb.readUInt32LE(20 + lenJson));

const alvos = (json.images ?? []).map((im, i) => ({ im, i })).filter(({ im }) =>
  im.mimeType === "image/png" && im.bufferView !== undefined && json.bufferViews[im.bufferView].byteLength >= MINIMO);
if (!alvos.length) { console.log("nenhum PNG grande para trocar"); process.exit(0); }

// ---------- Chrome headless só para codificar
const CHROME = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const porta = 9800 + Math.floor(Math.random() * 150);
const perfil = mkdtempSync(join(tmpdir(), "webp-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${porta}`, `--user-data-dir=${perfil}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
let alvo;
for (let i = 0; i < 50 && !alvo; i++) {
  try { alvo = (await (await fetch(`http://127.0.0.1:${porta}/json`)).json()).find((t) => t.type === "page"); } catch { await new Promise((r) => setTimeout(r, 200)); }
}
if (!alvo) throw new Error("o Chrome não abriu (defina CHROME com o caminho dele)");
const ws = new WebSocket(alvo.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let seq = 0; const pend = new Map();
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
const cdp = (method, params) => new Promise((r) => { const id = ++seq; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });

async function paraWebp(png) {
  const expr = `(async () => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(png.toString("base64"))}), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    const w = ${largura} && img.width > ${largura} ? ${largura} : img.width, h = Math.round(img.height * w / img.width);
    const c = new OffscreenCanvas(w, h), k = c.getContext("2d");
    k.imageSmoothingQuality = "high"; k.drawImage(img, 0, 0, w, h);
    const b = await c.convertToBlob({ type: "image/webp", quality: ${qualidade} });
    if (b.type !== "image/webp") throw new Error("este Chrome não codifica WebP");
    const u = new Uint8Array(await b.arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return JSON.stringify({ w, h, de: img.width + "x" + img.height, b64: btoa(s) });
  })()`;
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails || !r.result?.result?.value) throw new Error(JSON.stringify(r.result?.exceptionDetails ?? r));
  const v = JSON.parse(r.result.result.value);
  return { ...v, bytes: Buffer.from(v.b64, "base64") };
}

const novos = new Map();   // bufferView -> bytes novos
try {
  for (const { im, i } of alvos) {
    const v = json.bufferViews[im.bufferView];
    const png = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    const w = await paraWebp(png);
    novos.set(im.bufferView, w.bytes);
    im.mimeType = "image/webp";
    console.log(`imagem ${i} (${im.name ?? ""}): PNG ${w.de} ${Math.round(png.length / 1024)} KB -> WebP ${w.w}x${w.h} ${Math.round(w.bytes.length / 1024)} KB`);
  }
} finally { ws.close(); chrome.kill(); try { rmSync(perfil, { recursive: true, force: true }); } catch {} }

// ---------- texturas apontam para a imagem pela extensão (o glTF só aceita PNG/JPEG em "source")
const trocadas = new Set(alvos.map(({ i }) => i));
for (const t of json.textures ?? []) {
  if (!trocadas.has(t.source)) continue;
  t.extensions = { ...(t.extensions ?? {}), EXT_texture_webp: { source: t.source } };
  delete t.source;
}
for (const k of ["extensionsUsed", "extensionsRequired"]) json[k] = [...new Set([...(json[k] ?? []), "EXT_texture_webp"])];

// ---------- remonta o buffer 0 (o BIN): cada trecho usado, na ordem original, alinhado a 4 bytes.
// Trechos usados = bufferViews do buffer 0 e os dados comprimidos do meshopt que moram nele.
const refs = [];
json.bufferViews.forEach((v, i) => {
  if (v.buffer === 0) refs.push({ obj: v, chave: "byteOffset", tam: "byteLength", trocar: novos.get(i) });
  const m = v.extensions?.EXT_meshopt_compression;
  if (m && m.buffer === 0) refs.push({ obj: m, chave: "byteOffset", tam: "byteLength" });
});
refs.sort((a, b) => (a.obj[a.chave] ?? 0) - (b.obj[b.chave] ?? 0));
const partes = []; let pos = 0; const feitos = new Map();
for (const r of refs) {
  const ini = r.obj[r.chave] ?? 0, chave = `${ini}:${r.obj[r.tam]}`;
  if (!r.trocar && feitos.has(chave)) { r.obj[r.chave] = feitos.get(chave); continue; }   // trecho compartilhado
  const dados = r.trocar ?? bin.subarray(ini, ini + r.obj[r.tam]);
  const pad = (4 - (pos % 4)) % 4; if (pad) { partes.push(Buffer.alloc(pad)); pos += pad; }
  feitos.set(chave, pos);
  r.obj[r.chave] = pos; r.obj[r.tam] = dados.length;
  partes.push(dados); pos += dados.length;
}
const pad = (4 - (pos % 4)) % 4; if (pad) partes.push(Buffer.alloc(pad));
const novoBin = Buffer.concat(partes);
json.buffers[0].byteLength = pos;

// ---------- grava o GLB
let txt = Buffer.from(JSON.stringify(json), "utf8");
txt = Buffer.concat([txt, Buffer.alloc((4 - (txt.length % 4)) % 4, 0x20)]);
const cab = Buffer.alloc(12); cab.writeUInt32LE(0x46546c67, 0); cab.writeUInt32LE(2, 4);
const c1 = Buffer.alloc(8); c1.writeUInt32LE(txt.length, 0); c1.writeUInt32LE(0x4e4f534a, 4);
const c2 = Buffer.alloc(8); c2.writeUInt32LE(novoBin.length, 0); c2.writeUInt32LE(0x004e4942, 4);
const total = 12 + 8 + txt.length + 8 + novoBin.length; cab.writeUInt32LE(total, 8);
writeFileSync(saida, Buffer.concat([cab, c1, txt, c2, novoBin]));
console.log(`${entrada}: ${Math.round(glb.length / 1024)} KB -> ${saida}: ${Math.round(total / 1024)} KB`);
