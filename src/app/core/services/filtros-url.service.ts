import { Injectable } from '@angular/core';
import { ActivatedRoute, Params, Router } from '@angular/router';

/** Tipo de dato de un query param de listado. */
export type TipoDatoFiltroUrl = 'string' | 'number';

/** Definición de un query param dentro del esquema de un listado. */
export interface DefinicionFiltroUrl {
  tipo: TipoDatoFiltroUrl;
  /**
   * Opciones válidas del filtro. Si se define, un valor fuera de la lista
   * se descarta (se lee como `null`). Si se omite, cualquier valor no vacío
   * es válido (ids dinámicos, números de página, …).
   */
  opciones?: Array<string | number>;
}

/** Esquema de query params de un listado: nombre del param → definición. */
export type EsquemaFiltrosUrl = Record<string, DefinicionFiltroUrl>;

/** Estado de un listado en la URL: nombre del param → valor (`null` = sin filtro). */
export type EstadoFiltrosUrl = Record<string, string | number | null>;

/** Valores crudos de la URL: nombre del param → valor leído. */
type ValoresCrudos = Record<string, string | string[] | null | undefined>;

/**
 * Lee el estado de un listado desde valores crudos de la URL, validando
 * cada valor contra el esquema. Un valor ausente, vacío, no convertible o
 * fuera de las opciones permitidas se descarta (`null`): una URL editada a
 * mano nunca debe romper el listado.
 */
export function leerEstadoFiltros(
  crudo: ValoresCrudos,
  esquema: EsquemaFiltrosUrl
): EstadoFiltrosUrl {
  const estado: EstadoFiltrosUrl = {};
  Object.keys(esquema).forEach(param => {
    estado[param] = leerValor(crudo[param], esquema[param]);
  });
  return estado;
}

function leerValor(
  valorCrudo: string | string[] | null | undefined,
  definicion: DefinicionFiltroUrl
): string | number | null {
  const valor = Array.isArray(valorCrudo) ? valorCrudo[0] : valorCrudo;
  if (valor === null || valor === undefined || valor === '') {
    return null;
  }
  if (definicion.tipo === 'number') {
    const numero = Number(valor);
    if (!Number.isFinite(numero)) {
      return null;
    }
    if (definicion.opciones && !definicion.opciones.includes(numero)) {
      return null;
    }
    return numero;
  }
  if (definicion.opciones && !definicion.opciones.includes(valor)) {
    return null;
  }
  return valor;
}

/**
 * Serializa un estado a query params para la URL: los valores `null`/vacíos
 * se omiten, de modo que un filtro en su valor por defecto no ocupa URL.
 */
export function serializarEstadoFiltros(estado: EstadoFiltrosUrl): Params {
  const params: Params = {};
  Object.keys(estado).forEach(param => {
    const valor = estado[param];
    if (valor === null || valor === undefined || valor === '') {
      return;
    }
    params[param] = String(valor);
  });
  return params;
}

/** Extrae un valor string del estado (`null` si no está o es de otro tipo). */
export function textoEstado(estado: EstadoFiltrosUrl, param: string): string | null {
  const valor = estado[param];
  return typeof valor === 'string' ? valor : null;
}

/** Extrae un valor numérico del estado (`null` si no está o es de otro tipo). */
export function numeroEstado(estado: EstadoFiltrosUrl, param: string): number | null {
  const valor = estado[param];
  return typeof valor === 'number' ? valor : null;
}

/**
 * Normaliza un número de página leído de la URL: enteros >= 1.
 * (La página 1 es el valor por defecto y no se escribe en la URL.)
 */
export function normalizarPagina(valor: number | null): number {
  if (valor == null) {
    return 1;
  }
  return Math.max(1, Math.floor(valor));
}

/**
 * Persistencia del estado de un listado (filtros, búsqueda y página) en los
 * query params de la ruta.
 *
 * - `leer()` restaura el estado al abrir el listado (refresh, deep-link,
 *   botón "atrás" del navegador).
 * - `escribir()` lo guarda en cada cambio, con `replaceUrl` para no llenar
 *   el historial con cada cambio de filtro.
 * - `escribirBusqueda()` hace lo mismo con debounce: el texto de búsqueda
 *   cambia con cada tecla y no debe disparar una navegación por tecla.
 * - `cancelar()` descarta la escritura pendiente al destruir el listado.
 */
@Injectable({ providedIn: 'root' })
export class FiltrosUrlService {

  private static readonly DEBOUNCE_BUSQUEDA_MS = 300;

  private timerBusqueda?: ReturnType<typeof setTimeout>;

  constructor(private router: Router) { }

  /** Restaura el estado de un listado desde los query params de la ruta. */
  leer(route: ActivatedRoute, esquema: EsquemaFiltrosUrl): EstadoFiltrosUrl {
    const crudo: ValoresCrudos = {};
    Object.keys(esquema).forEach(param => {
      crudo[param] = route.snapshot.queryParamMap.get(param);
    });
    return leerEstadoFiltros(crudo, esquema);
  }

  /** Guarda el estado en la URL de inmediato (cancela una búsqueda pendiente). */
  escribir(route: ActivatedRoute, esquema: EsquemaFiltrosUrl, estado: EstadoFiltrosUrl): void {
    this.cancelar();
    this.navegar(route, esquema, estado);
  }

  /** Igual que `escribir`, pero con debounce (para el texto de búsqueda). */
  escribirBusqueda(route: ActivatedRoute, esquema: EsquemaFiltrosUrl, estado: EstadoFiltrosUrl): void {
    if (this.timerBusqueda) {
      clearTimeout(this.timerBusqueda);
    }
    this.timerBusqueda = setTimeout(() => {
      this.timerBusqueda = undefined;
      this.navegar(route, esquema, estado);
    }, FiltrosUrlService.DEBOUNCE_BUSQUEDA_MS);
  }

  /** Descarta la escritura de búsqueda pendiente (al destruir el listado). */
  cancelar(): void {
    if (this.timerBusqueda) {
      clearTimeout(this.timerBusqueda);
      this.timerBusqueda = undefined;
    }
  }

  private navegar(route: ActivatedRoute, esquema: EsquemaFiltrosUrl, estado: EstadoFiltrosUrl): void {
    const queryParams = serializarEstadoFiltros(estado);
    if (this.yaCoincide(route, esquema, queryParams)) {
      return;
    }
    this.router.navigate([], { relativeTo: route, queryParams, replaceUrl: true });
  }

  /** ¿La URL actual ya representa exactamente este estado? */
  private yaCoincide(route: ActivatedRoute, esquema: EsquemaFiltrosUrl, queryParams: Params): boolean {
    const actual = route.snapshot.queryParamMap;
    const claves = new Set([...Object.keys(queryParams), ...Object.keys(esquema)]);
    for (const clave of claves) {
      const valorActual = actual.get(clave) ?? undefined;
      const valorNuevo = (queryParams[clave] as string | undefined) ?? undefined;
      if (valorActual !== valorNuevo) {
        return false;
      }
    }
    return true;
  }
}
