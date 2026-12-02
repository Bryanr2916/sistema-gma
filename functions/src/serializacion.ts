import * as admin from "firebase-admin";

/**
 * JSON no puede representar los tipos propios de Firestore (Timestamp,
 * GeoPoint, DocumentReference, Bytes). Al serializar se guardan con la
 * marca `__gma` para poder deserializarlos después sin perder información.
 */
const MARCA = "__gma";

/**
 * Convierte un valor de Firestore en uno representable en JSON.
 * Se aplica recursivamente a arrays y objetos.
 */
export function serializarValor(valor: any): any {
  if (valor === undefined) return { [MARCA]: "undefined" };
  if (valor === null) return null;

  if (valor instanceof admin.firestore.Timestamp) {
    return { [MARCA]: "timestamp", iso: valor.toDate().toISOString() };
  }

  if (valor instanceof admin.firestore.GeoPoint) {
    return { [MARCA]: "geopoint", lat: valor.latitude, lng: valor.longitude };
  }

  if (valor instanceof admin.firestore.DocumentReference) {
    return { [MARCA]: "referencia", ruta: valor.path };
  }

  if (Buffer.isBuffer(valor)) {
    return { [MARCA]: "bytes", base64: valor.toString("base64") };
  }

  if (Array.isArray(valor)) {
    return valor.map(serializarValor);
  }

  if (typeof valor === "object") {
    const salida: Record<string, any> = {};
    for (const clave of Object.keys(valor)) {
      salida[clave] = serializarValor(valor[clave]);
    }
    return salida;
  }

  return valor;
}

/**
 * Invierte `serializarValor`: reconstruye los tipos especiales de Firestore
 * a partir de su representación JSON. `db` se usa para reconstruir las
 * referencias a documentos.
 */
export function deserializarValor(valor: any, db: admin.firestore.Firestore): any {
  if (valor === null || typeof valor !== "object") return valor;

  if (Array.isArray(valor)) {
    return valor.map((item) => deserializarValor(item, db));
  }

  if (MARCA in valor) {
    switch (valor[MARCA]) {
      case "timestamp":
        return admin.firestore.Timestamp.fromDate(new Date(valor.iso));
      case "geopoint":
        return new admin.firestore.GeoPoint(valor.lat, valor.lng);
      case "referencia":
        return db.doc(valor.ruta);
      case "bytes":
        return Buffer.from(valor.base64, "base64");
      case "undefined":
        return undefined;
    }
  }

  const salida: Record<string, any> = {};
  for (const clave of Object.keys(valor)) {
    salida[clave] = deserializarValor(valor[clave], db);
  }
  return salida;
}
