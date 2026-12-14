// Gera public/*.glb.gz antes do build (roda no "prebuild" do package.json).
// O CDN da Hostinger não comprime model/gltf-binary, então os modelos 3D iam crus (1,2 MB).
// Com gzip vão pela metade; o garrafa-3d.js baixa o .gz e descomprime no navegador.
// Só refaz o .gz quando o .glb é mais novo, para não mexer em arquivo à toa.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, constants } from "node:zlib";

const pasta = join(import.meta.dirname, "..", "public");
for (const nome of readdirSync(pasta).filter((n) => n.endsWith(".glb"))) {
  const origem = join(pasta, nome), destino = `${origem}.gz`;
  let atual = false;
  try { atual = statSync(destino).mtimeMs >= statSync(origem).mtimeMs; } catch {}
  if (atual) continue;
  const bruto = readFileSync(origem);
  const gz = gzipSync(bruto, { level: constants.Z_BEST_COMPRESSION });
  writeFileSync(destino, gz);
  console.log(`${nome}: ${Math.round(bruto.length / 1024)} KB -> ${Math.round(gz.length / 1024)} KB (${nome}.gz)`);
}
