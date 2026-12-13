// Prepara los datos de calles de Culiacán para el motor de ruteo propio (Valhalla):
//   1. descarga el extracto de OpenStreetMap de México (Geofabrik) si no está;
//   2. lo recorta al área de Culiacán con osmium (instalado, o en Docker si no lo está);
//   3. deja `culiacan.osm.pbf` en la carpeta que monta docker-compose (el contenedor construye los tiles al arrancar).
//
// Uso:
//   npm run calles:preparar                 descarga, recorta y muestra cómo levantar el motor
//   npm run calles:preparar -- --actualizar vuelve a descargar el extracto (datos nuevos de OSM)
//   npm run calles:preparar -- --iniciar    además levanta el motor (docker compose --profile calles up -d)
//
// Variables (todas opcionales):
//   CALLES_DIR       carpeta de trabajo y de montaje          (por defecto data/calles dentro del proyecto)
//   CALLES_BBOX      "oeste,sur,este,norte" del recorte       (por defecto -107.60,24.62,-107.20,24.95)
//   CALLES_PBF_URL   extracto de origen                       (por defecto México completo de Geofabrik)
//   CALLES_ORIGEN_DIR carpeta del extracto completo (por defecto CALLES_DIR + "-origen", fuera del montaje)
//   CALLES_PBF_LOCAL ruta a un .osm.pbf ya descargado (omite la descarga)
//   OSMIUM_IMAGE     imagen Docker con osmium si no está instalado (por defecto stefda/osmium-tool)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(raiz, process.env.CALLES_DIR || path.join('data', 'calles'));
const bbox = process.env.CALLES_BBOX || '-107.60,24.62,-107.20,24.95';
const urlPbf = process.env.CALLES_PBF_URL || 'https://download.geofabrik.de/north-america/mexico-latest.osm.pbf';
const imagenOsmium = process.env.OSMIUM_IMAGE || 'stefda/osmium-tool';
const actualizar = process.argv.includes('--actualizar');
const iniciar = process.argv.includes('--iniciar');

if (!/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/.test(bbox)) throw new Error('CALLES_BBOX debe ser "oeste,sur,este,norte" en grados');
fs.mkdirSync(dir, { recursive: true });

// El extracto completo va FUERA de la carpeta que monta Docker: Valhalla construye los tiles con todos los .pbf que encuentre ahí
const dirOrigen = path.resolve(raiz, process.env.CALLES_ORIGEN_DIR || `${dir}-origen`);
const origen = process.env.CALLES_PBF_LOCAL ? path.resolve(process.env.CALLES_PBF_LOCAL) : path.join(dirOrigen, 'mexico.osm.pbf');
const salida = path.join(dir, 'culiacan.osm.pbf');

if (!process.env.CALLES_PBF_LOCAL && (actualizar || !fs.existsSync(origen))) {
  console.log(`Descargando ${urlPbf} (≈650 MB; puede tardar)…`);
  const res = await fetch(urlPbf, { headers: { 'User-Agent': 'EnlaceCuliacan-calles/1.0' } });
  if (!res.ok || !res.body) throw new Error(`La descarga falló: ${res.status}`);
  fs.mkdirSync(dirOrigen, { recursive: true });
  const parcial = `${origen}.part`;
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(parcial));
  fs.renameSync(parcial, origen);
}
if (!fs.existsSync(origen)) throw new Error(`No existe ${origen}`);

console.log(`Recortando a ${bbox}…`);
const args = ['extract', '-b', bbox, '--strategy=complete_ways', '--overwrite'];
let r = spawnSync('osmium', [...args, '-o', salida, origen], { stdio: 'inherit' });
if (r.error) {
  // osmium no está instalado: se usa Docker (se monta la carpeta del extracto y la de salida)
  const docker = ['run', '--rm', '--entrypoint', 'osmium', '-v', `${path.dirname(origen)}:/origen:ro`, '-v', `${dir}:/destino`, imagenOsmium];
  r = spawnSync('docker', [...docker, ...args, '-o', '/destino/culiacan.osm.pbf', `/origen/${path.basename(origen)}`], { stdio: 'inherit' });
  if (r.error) throw new Error('Se necesita osmium o Docker para recortar el extracto (ver INSTALACION.md).');
}
if (r.status !== 0) throw new Error(`El recorte falló (código ${r.status})`);
console.log(`Listo: ${salida} (${(fs.statSync(salida).size / 1e6).toFixed(1)} MB)`);

if (iniciar) {
  const c = spawnSync('docker', ['compose', '--profile', 'calles', 'up', '-d', 'valhalla'], {
    cwd: raiz,
    stdio: 'inherit',
    env: { ...process.env, CALLES_DIR: dir, CALLES_REBUILD: actualizar ? 'True' : process.env.CALLES_REBUILD || 'False' },
  });
  if (c.status !== 0) throw new Error('No se pudo levantar el motor con Docker Compose');
  console.log('Motor iniciando: la primera vez construye los tiles (unos minutos). Revisa: docker compose logs -f valhalla');
} else {
  console.log('Siguiente paso: docker compose --profile calles up -d valhalla   (con --actualizar usa CALLES_REBUILD=True)');
}
console.log('Para usarlo en la app: ROUTING_ENGINE=valhalla y ROUTING_URL=http://localhost:8002 en .env, y reiniciar el servidor.');
