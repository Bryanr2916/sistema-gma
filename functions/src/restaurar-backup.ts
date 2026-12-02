import * as admin from "firebase-admin";
import { deserializarValor } from "./serializacion";

/**
 * Restaura un backup generado por las functions `generarBackup` /
 * `backupProgramado` (carpeta `backups/firestore/<fecha>` en el bucket).
 *
 * Uso:
 *   npm run restaurar -- <carpeta> [--confirmar] [--proyecto <id>]
 *
 *   Sin --confirmar hace una simulación (dry run): muestra qué se restauraría
 *   sin escribir nada. Con --confirmar escribe los documentos en Firestore.
 *
 * Requiere credenciales de Google Cloud con acceso al proyecto:
 *   - `gcloud auth application-default login`, o
 *   - variable de entorno GOOGLE_APPLICATION_CREDENTIALS con el JSON de una
 *     cuenta de servicio.
 */

const PREFIJO_BACKUPS = "backups/firestore";
const TAMANO_LOTE = 450;

type Bucket = ReturnType<admin.storage.Storage["bucket"]>;

interface ManifiestoBackup {
  fecha: string;
  origen: string;
  totalDocumentos: number;
  colecciones: { nombre: string; documentos: number; bytes: number }[];
  archivos: { nombre: string; bytes: number }[];
}

interface Argumentos {
  carpeta: string;
  confirmar: boolean;
  proyecto: string;
}

function parsearArgumentos(): Argumentos | null {
  const args = process.argv.slice(2);
  const posicionales = args.filter((arg) => !arg.startsWith("--"));
  const indiceProyecto = args.indexOf("--proyecto");

  const carpeta = posicionales[0];
  if (!carpeta) {
    console.error("Uso: npm run restaurar -- <carpeta> [--confirmar] [--proyecto <id>]");
    console.error("Ejemplo: npm run restaurar -- 2026-11-24-03-00-00");
    return null;
  }

  return {
    carpeta,
    confirmar: args.includes("--confirmar"),
    proyecto:
      (indiceProyecto >= 0 ? args[indiceProyecto + 1] : undefined) ??
      process.env.GCLOUD_PROJECT ??
      process.env.GOOGLE_CLOUD_PROJECT ??
      "gma-sistema-e71c2"
  };
}

async function leerManifiesto(bucket: Bucket, carpeta: string): Promise<ManifiestoBackup> {
  try {
    const [contenido] = await bucket.file(`${PREFIJO_BACKUPS}/${carpeta}/manifest.json`).download();
    return JSON.parse(contenido.toString("utf-8"));
  } catch (e) {
    throw new Error(
      `No se encontró el manifiesto en ${PREFIJO_BACKUPS}/${carpeta}/manifest.json. ` +
        `Verifica que el nombre de la carpeta sea correcto.`
    );
  }
}

function imprimirAdvertencias(): void {
  console.log("\nADVERTENCIAS antes de restaurar:");
  console.log("  - La restauración SOBRESCRIBE los documentos existentes con los del backup.");
  console.log("  - Al modificar documentos de empresas/normativas/permisos, las functions");
  console.log("    de limpieza pueden borrar archivos actuales de Storage (logos, PDFs).");
  console.log("  - Prueba primero en un entorno con colecciones -dev antes de producción.");
}

async function restaurarColeccion(
  db: admin.firestore.Firestore,
  bucket: Bucket,
  carpeta: string,
  archivo: string,
  confirmar: boolean
): Promise<number> {
  const [contenido] = await bucket.file(`${PREFIJO_BACKUPS}/${carpeta}/${archivo}`).download();
  const lineas = contenido.toString("utf-8").split("\n").filter((linea) => linea.trim().length > 0);

  if (!confirmar) {
    console.log(`  ${archivo}: ${lineas.length} documentos (simulación, no se escribe nada)`);
    return lineas.length;
  }

  let lote = db.batch();
  let pendientes = 0;
  let restaurados = 0;
  let ignorados = 0;

  for (const linea of lineas) {
    let registro: { ruta?: string; datos?: any };
    try {
      registro = JSON.parse(linea);
    } catch (e) {
      ignorados++;
      continue;
    }

    if (!registro.ruta || registro.datos === undefined) {
      ignorados++;
      continue;
    }

    lote.set(db.doc(registro.ruta), deserializarValor(registro.datos, db));
    pendientes++;
    restaurados++;

    if (pendientes >= TAMANO_LOTE) {
      await lote.commit();
      lote = db.batch();
      pendientes = 0;
      console.log(`  ${archivo}: ${restaurados}/${lineas.length} documentos...`);
    }
  }

  if (pendientes > 0) {
    await lote.commit();
  }

  if (ignorados > 0) {
    console.log(`  ${archivo}: ${ignorados} líneas inválidas ignoradas`);
  }

  console.log(`  ${archivo}: ${restaurados} documentos restaurados`);
  return restaurados;
}

async function main(): Promise<void> {
  const args = parsearArgumentos();
  if (!args) {
    process.exitCode = 1;
    return;
  }

  admin.initializeApp({ projectId: args.proyecto });

  const db = admin.firestore();
  const bucket = admin.storage().bucket();

  console.log(`Proyecto:  ${args.proyecto}`);
  console.log(`Backup:    ${PREFIJO_BACKUPS}/${args.carpeta}`);

  const manifiesto = await leerManifiesto(bucket, args.carpeta);

  console.log(`Fecha:     ${manifiesto.fecha}`);
  console.log(`Origen:    ${manifiesto.origen}`);
  console.log(`Colecciones: ${manifiesto.colecciones.length}`);
  console.log(`Documentos:  ${manifiesto.totalDocumentos}`);

  imprimirAdvertencias();

  if (!args.confirmar) {
    console.log("\nMODO SIMULACIÓN: nada fue restaurado. Repite el comando con --confirmar para restaurar.\n");

    let total = 0;
    for (const archivo of manifiesto.archivos) {
      total += await restaurarColeccion(db, bucket, args.carpeta, archivo.nombre, false);
    }
    console.log(`\nSe restaurarían ${total} documentos. No se escribió nada.\n`);
    return;
  }

  console.log("\nRestaurando...");

  let total = 0;
  for (const archivo of manifiesto.archivos) {
    total += await restaurarColeccion(db, bucket, args.carpeta, archivo.nombre, true);
  }

  console.log(`\nRestauración completada: ${total} documentos escritos en Firestore.\n`);
}

main().catch((e) => {
  console.error("\nError al restaurar:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
