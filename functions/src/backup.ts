import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import * as logger from "firebase-functions/logger";
import * as admin from "firebase-admin";
import { serializarValor } from "./serializacion";

/**
 * Retención de backups: se eliminan las carpetas de backup con más de
 * esta cantidad de días en cada ejecución del backup programado.
 */
export const DIAS_RETENCION_BACKUP = 180;

/** Carpeta raíz de los backups dentro del bucket de Storage. */
const PREFIJO_BACKUPS = "backups/firestore";

/** Debe coincidir con TIPOS_USUARIO.adminSistema (src/app/core/services/constantes.ts). */
const TIPO_ADMIN_SISTEMA = 1;

/** Documentos leídos por consulta al recorrer cada colección. */
const TAMANO_PAGINA = 300;

type OrigenBackup = "manual" | "programado";

interface ManifiestoBackup {
  version: number;
  fecha: string;
  origen: OrigenBackup;
  proyecto: string;
  totalDocumentos: number;
  colecciones: { nombre: string; documentos: number; bytes: number }[];
  archivos: { nombre: string; bytes: number }[];
}

type ResultadoBackup = ManifiestoBackup & { carpeta: string };

// `admin.initializeApp()` corre en index.ts al cargar el módulo; como este
// archivo se importa desde ahí, el acceso al SDK debe ser perezoso para no
// ejecutarlo antes de inicializar.
type Bucket = ReturnType<admin.storage.Storage["bucket"]>;

function db(): admin.firestore.Firestore {
  return admin.firestore();
}

function bucket(): Bucket {
  return admin.storage().bucket();
}

/** Verifica en el servidor que el usuario es adminSistema en la colección indicada. */
async function esAdminSistema(uid: string, coleccionUsuarios: string): Promise<boolean> {
  try {
    const snap = await db().collection(coleccionUsuarios).where("uid", "==", uid).limit(1).get();
    if (snap.empty) return false;
    return snap.docs[0].data()["tipo"] === TIPO_ADMIN_SISTEMA;
  } catch (e) {
    logger.error("No se pudo verificar el tipo de usuario", e);
    return false;
  }
}

/** Lanza el error estándar si la petición no viene de un adminSistema autenticado. */
async function exigirAdmin(request: { auth?: { uid: string } | null; data: any }): Promise<void> {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Debe iniciar sesión.");
  }

  const entorno = request.data?.entorno === "dev" ? "dev" : "prod";
  const coleccionUsuarios = entorno === "dev" ? "usuarios-dev" : "usuarios";

  const permitido = await esAdminSistema(request.auth.uid, coleccionUsuarios);
  if (!permitido) {
    throw new HttpsError("permission-denied", "Solo administradores del sistema pueden gestionar backups.");
  }
}

/** Nombre de carpeta con fecha local (America/Caracas): 2026-11-24-03-00-00. */
function fechaCarpeta(fecha: Date): string {
  return fecha
    .toLocaleString("sv-SE", { timeZone: "America/Caracas" })
    .replace(/:/g, "-")
    .replace(" ", "-");
}

/** Devuelve un nombre de carpeta libre (agrega sufijo si ya existe). */
async function carpetaDisponible(base: string): Promise<string> {
  let carpeta = base;
  let intento = 1;

  while (true) {
    const [existe] = await bucket().file(`${PREFIJO_BACKUPS}/${carpeta}/manifest.json`).exists();
    if (!existe) return carpeta;
    carpeta = `${base}-${intento++}`;
  }
}

/** Recorre una colección completa por páginas y devuelve sus líneas JSONL. */
async function exportarColeccion(nombre: string): Promise<{ lineas: string[]; documentos: number }> {
  const lineas: string[] = [];
  let ultimo: admin.firestore.QueryDocumentSnapshot | undefined;
  let documentos = 0;

  while (true) {
    let consulta: admin.firestore.Query = db().collection(nombre).limit(TAMANO_PAGINA);
    if (ultimo) consulta = consulta.startAfter(ultimo);

    const pagina = await consulta.get();
    if (pagina.empty) break;

    for (const doc of pagina.docs) {
      lineas.push(JSON.stringify({ ruta: doc.ref.path, datos: serializarValor(doc.data()) }));
    }

    documentos += pagina.size;
    ultimo = pagina.docs[pagina.docs.length - 1];

    if (pagina.size < TAMANO_PAGINA) break;
  }

  return { lineas, documentos };
}

/**
 * Genera un backup completo de Firestore (todas las colecciones, prod y -dev),
 * lo sube al bucket y aplica la política de retención.
 */
async function exportarBackup(origen: OrigenBackup, uid?: string): Promise<ResultadoBackup> {
  const fecha = new Date();
  const carpeta = await carpetaDisponible(fechaCarpeta(fecha));

  const manifiesto: ManifiestoBackup = {
    version: 1,
    fecha: fecha.toISOString(),
    origen,
    proyecto: process.env.GCLOUD_PROJECT ?? "desconocido",
    totalDocumentos: 0,
    colecciones: [],
    archivos: []
  };

  const colecciones = await db().listCollections();

  for (const coleccion of colecciones) {
    const { lineas, documentos } = await exportarColeccion(coleccion.id);

    manifiesto.colecciones.push({
      nombre: coleccion.id,
      documentos,
      bytes: 0
    });
    manifiesto.totalDocumentos += documentos;

    if (documentos === 0) continue;

    const contenido = lineas.join("\n") + "\n";
    const buffer = Buffer.from(contenido, "utf-8");
    const archivo = `${coleccion.id}.jsonl`;

    await bucket().file(`${PREFIJO_BACKUPS}/${carpeta}/${archivo}`).save(buffer, {
      contentType: "application/x-ndjson",
      resumable: false
    });

    const entrada = manifiesto.colecciones[manifiesto.colecciones.length - 1];
    entrada.bytes = buffer.byteLength;
    manifiesto.archivos.push({ nombre: archivo, bytes: buffer.byteLength });

    logger.info(`[backup] ${coleccion.id}: ${documentos} documentos (${buffer.byteLength} bytes)`);
  }

  await bucket().file(`${PREFIJO_BACKUPS}/${carpeta}/manifest.json`).save(
    Buffer.from(JSON.stringify(manifiesto, null, 2), "utf-8"),
    { contentType: "application/json", resumable: false }
  );

  await limpiarBackupsViejos();
  await registrarAuditoria(carpeta, manifiesto, uid);

  logger.info(
    `[backup] Backup ${origen} completado: ${manifiesto.totalDocumentos} documentos en ${manifiesto.colecciones.length} colecciones.`
  );

  return { ...manifiesto, carpeta };
}

/** Elimina las carpetas de backup con más de DIAS_RETENCION_BACKUP días. */
async function limpiarBackupsViejos(): Promise<void> {
  const resultado = await bucket().getFiles({
    prefix: `${PREFIJO_BACKUPS}/`,
    delimiter: "/"
  });
  const carpetas: string[] = ((resultado[2] as any)?.prefixes ?? []) as string[];

  const limite = Date.now() - DIAS_RETENCION_BACKUP * 24 * 60 * 60 * 1000;

  for (const carpeta of carpetas) {
    const nombre = carpeta.replace(`${PREFIJO_BACKUPS}/`, "").replace(/\/$/, "");
    const fechaCarpetaMs = Date.parse(`${nombre.slice(0, 10)}T00:00:00Z`);

    if (Number.isNaN(fechaCarpetaMs) || fechaCarpetaMs >= limite) continue;

    const [archivos] = await bucket().getFiles({ prefix: `${PREFIJO_BACKUPS}/${nombre}/` });
    await Promise.all(archivos.map((archivo) => archivo.delete({ ignoreNotFound: true })));
    logger.info(`[backup] Retención: eliminada carpeta ${nombre} (>${DIAS_RETENCION_BACKUP} días)`);
  }
}

/** Registra el evento en la colección de auditoría (nunca lanza). */
async function registrarAuditoria(carpeta: string, manifiesto: ManifiestoBackup, uid?: string): Promise<void> {
  try {
    let usuario: any = {
      uid: "sistema",
      correo: null,
      nombre: "Backup programado",
      tipo: null,
      empresaId: null
    };

    if (uid) {
      const [docSnap, usuarioAuth] = await Promise.all([
        db().collection("usuarios").where("uid", "==", uid).limit(1).get(),
        admin.auth().getUser(uid).catch(() => null)
      ]);
      const dato = docSnap.docs[0]?.data();

      usuario = {
        uid,
        correo: dato?.["correo"] ?? usuarioAuth?.email ?? null,
        nombre: dato?.["nombre"] ?? null,
        tipo: dato?.["tipo"] ?? null,
        empresaId: dato?.["empresaId"] ?? null
      };
    }

    await db().collection("auditoria").add({
      coleccion: "backups",
      accion: "crear",
      documentoId: carpeta,
      usuario,
      empresaId: usuario.empresaId ?? null,
      cambios: [],
      datosPrevios: null,
      detalle: {
        origen: manifiesto.origen,
        totalDocumentos: manifiesto.totalDocumentos,
        colecciones: manifiesto.colecciones.length
      },
      fecha: admin.firestore.FieldValue.serverTimestamp()
    });
  } catch (e) {
    logger.warn("[backup] No se pudo registrar la auditoría del backup", e);
  }
}

/** Backup bajo demanda desde la aplicación (solo adminSistema). */
export const generarBackup = onCall({ timeoutSeconds: 300 }, async (request) => {
  await exigirAdmin(request);

  logger.info(`[backup] Backup manual solicitado por ${request.auth?.uid}`);
  return exportarBackup("manual", request.auth?.uid);
});

/** Lista los backups existentes con su manifiesto (solo adminSistema). */
export const listarBackups = onCall({ timeoutSeconds: 60 }, async (request) => {
  await exigirAdmin(request);

  const resultado = await bucket().getFiles({
    prefix: `${PREFIJO_BACKUPS}/`,
    delimiter: "/"
  });
  const carpetas: string[] = ((resultado[2] as any)?.prefixes ?? []) as string[];

  const manifiestos: (ResultadoBackup | null)[] = await Promise.all(
    carpetas.map(async (carpeta) => {
      const nombre = carpeta.replace(`${PREFIJO_BACKUPS}/`, "").replace(/\/$/, "");
      try {
        const [contenido] = await bucket().file(`${carpeta}manifest.json`).download();
        const manifiesto: ManifiestoBackup = JSON.parse(contenido.toString("utf-8"));
        return { ...manifiesto, carpeta: nombre };
      } catch (e) {
        logger.warn(`[backup] No se pudo leer el manifiesto de ${nombre}`, e);
        return null;
      }
    })
  );

  // Las carpetas empiezan por fecha: orden descendente = más reciente primero.
  return manifiestos
    .filter((manifiesto): manifiesto is ResultadoBackup => manifiesto !== null)
    .sort((a, b) => b.carpeta.localeCompare(a.carpeta));
});

/** Backup automático semanal (domingos 3:00 AM, America/Caracas). */
export const backupProgramado = onSchedule(
  {
    schedule: "0 3 * * 0",
    timeZone: "America/Caracas",
    timeoutSeconds: 540
  },
  async () => {
    logger.info("[backup] Iniciando backup programado semanal...");
    await exportarBackup("programado");
    logger.info("[backup] Backup programado completado.");
  }
);
