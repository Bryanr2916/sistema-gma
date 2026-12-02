import { Component, OnDestroy, OnInit } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import type { QueryDocumentSnapshot } from '@angular/fire/firestore';
import {
  EsquemaFiltrosUrl,
  EstadoFiltrosUrl,
  FiltrosUrlService,
  normalizarPagina,
  numeroEstado,
  textoEstado
} from 'src/app/core/services/filtros-url.service';
import { MensajesService } from 'src/app/core/services/mensajes.service';
import { NormativaService } from 'src/app/core/services/normativa.service';
import { TiposNormativasService } from 'src/app/core/services/tipos-normativas.service';
import { filtrarListado } from 'src/app/core/utils/filtros';
import { TruncarTextoPipe } from 'src/app/share/pipes/truncar-texto.pipe';

type ElementoPaginacion =
  | { tipo: 'pagina'; num: number }
  | { tipo: 'ellipsis' };

/**
 * Query params que persisten el estado de este listado en la URL.
 * `tipo` es dinámico (ids de tipos de normativa): se valida contra las
 * opciones cargadas al iniciar.
 */
const ESQUEMA_URL: EsquemaFiltrosUrl = {
  q: { tipo: 'string' },
  tipo: { tipo: 'string' },
  archivo: { tipo: 'string', opciones: ['con', 'sin'] },
  pagina: { tipo: 'number' }
};

@Component({
  selector: 'app-index',
  templateUrl: './index.component.html',
  styleUrls: ['./index.component.scss'],
  providers: [TruncarTextoPipe]
})
export class IndexComponent implements OnInit, OnDestroy {

  readonly TAMANO_PAGINA = 20;

  cargandoInicial = true;
  cargandoListado = false;
  busqueda = "";
  tipos: any[] = [];
  ths = ["#", "Título", "Número", "Archivo", "Tipo de Normativa"];
  filaSeleccionada = -1;

  /** Opciones del filtro de tipo de normativa, derivadas de `tipos`. */
  opcionesTipo: any[] = [];
  /** Opciones del filtro de archivo (estáticas). */
  opcionesArchivo = [
    { key: 'con', label: 'Con archivo' },
    { key: 'sin', label: 'Sin archivo' }
  ];
  /** Filtros del listado: null = "Todos". */
  filtroTipo: string | null = null;
  filtroArchivo: string | null = null;

  paginaActual = 1;
  /** Página pedida en la URL al abrir el listado (1 = sin página en la URL). */
  private paginaRestaurada = 1;
  totalRegistros = 0;
  totalPaginas = 0;
  normativasFiltradas: any[] = [];

  /** Último documento de cada página ya resuelta (clave = número de página, base 1). */
  private ultimoDocPorPagina = new Map<number, QueryDocumentSnapshot>();

  /** Items cacheados por página para evitar consultas al revisitar. */
  private itemsPorPagina = new Map<number, any[]>();

  /** Dataset completo cacheado para búsqueda global. */
  private normativasTodasCache: any[] | null = null;

  /** Resultados filtrados del término de búsqueda actual. */
  private resultadosBusqueda: any[] = [];

  private debounceBusqueda?: ReturnType<typeof setTimeout>;

  /** Hay algún filtro de dropdown activo. */
  get hayFiltrosActivos(): boolean {
    return this.filtroTipo != null || this.filtroArchivo != null;
  }

  /**
   * Modo listado en cliente: búsqueda o filtro activo → se usa el listado
   * completo cacheado y se pagina con `slice()` (mismo mecanismo que la búsqueda).
   */
  get enModoCliente(): boolean {
    return this.busqueda.trim().length > 0 || this.hayFiltrosActivos;
  }

  constructor(private titleService: Title, private mensajesService: MensajesService,
    private normativaService: NormativaService, private tiposService: TiposNormativasService,
    private truncarTexto: TruncarTextoPipe, private router: Router,
    private route: ActivatedRoute, private filtrosUrl: FiltrosUrlService
  ) { }

  ngOnInit(): void {
    this.titleService.setTitle("GMA Sistema - Normativas");
    // Restaura filtros, búsqueda y página guardados en la URL.
    const estado = this.filtrosUrl.leer(this.route, ESQUEMA_URL);
    this.busqueda = (textoEstado(estado, 'q') ?? '').trim();
    this.filtroTipo = textoEstado(estado, 'tipo');
    this.filtroArchivo = textoEstado(estado, 'archivo');
    this.paginaRestaurada = normalizarPagina(numeroEstado(estado, 'pagina'));
    this.tiposService.obtenerTipos().subscribe({
      next: (datos) => {
        this.tipos = datos;
        this.opcionesTipo = datos.map(t => ({ key: t.id, label: t.nombre }));
        // El tipo restaurado debe existir: si ya no, se descarta (y se limpia la URL).
        if (this.filtroTipo != null && !this.opcionesTipo.some(o => o.key === this.filtroTipo)) {
          this.filtroTipo = null;
          this.sincronizarUrl();
        }
        void this.inicializarListado(true);
      },
      error: (err) => {
        console.error(err);
        this.cargandoInicial = false;
      }
    });
  }

  ngOnDestroy() {
    this.filtrosUrl.cancelar();
  }

  private async inicializarListado(esCargaInicial = false): Promise<void> {
    if (esCargaInicial && this.enModoCliente) {
      // Estado restaurado de la URL con filtros/búsqueda: se aplica en cliente.
      this.cargandoInicial = true;
      try {
        await this.aplicarListadoCliente(this.paginaRestaurada);
      } finally {
        this.cargandoInicial = false;
        this.sincronizarUrl();
      }
      return;
    }
    if (esCargaInicial) {
      this.cargandoInicial = true;
    } else {
      this.cargandoListado = true;
    }
    try {
      const [total, primera] = await Promise.all([
        this.normativaService.contarNormativas(),
        this.normativaService.obtenerNormativasPagina(this.TAMANO_PAGINA, null),
      ]);
      this.totalRegistros = total;
      this.totalPaginas = total === 0 ? 0 : Math.ceil(total / this.TAMANO_PAGINA);
      this.ultimoDocPorPagina.clear();
      this.itemsPorPagina.clear();
      this.paginaActual = 1;
      this.aplicarPagina(1, primera.items, primera.ultimoDoc);
      if (esCargaInicial) {
        // Restauración de página en modo servidor (ancla desde la página 0).
        const destino = Math.min(this.paginaRestaurada, this.totalPaginas);
        if (destino > 1) {
          await this.irAPagina(destino);
        }
      }
    } catch (e) {
      console.error(e);
      this.totalRegistros = 0;
      this.totalPaginas = 0;
      this.normativasFiltradas = [];
    } finally {
      if (esCargaInicial) {
        this.cargandoInicial = false;
        this.sincronizarUrl();
      } else {
        this.cargandoListado = false;
      }
    }
  }

  private aplicarPagina(
    n: number,
    items: any[],
    ultimoDoc: QueryDocumentSnapshot | null
  ): void {
    this.normativasFiltradas = items;
    this.paginaActual = n;
    this.itemsPorPagina.set(n, items);
    if (ultimoDoc) {
      this.ultimoDocPorPagina.set(n, ultimoDoc);
    } else {
      this.ultimoDocPorPagina.delete(n);
    }
  }

  private paginaAnclaMasCercana(destino: number): {
    pagina: number;
    cursor: QueryDocumentSnapshot | null;
  } {
    for (let p = destino - 1; p >= 1; p--) {
      const cursor = this.ultimoDocPorPagina.get(p);
      if (cursor) {
        return { pagina: p, cursor };
      }
    }
    return { pagina: 0, cursor: null };
  }

  private guardarRangoPaginas(
    paginas: Map<number, { items: any[]; ultimoDoc: QueryDocumentSnapshot | null }>
  ): void {
    paginas.forEach((data, pagina) => {
      this.itemsPorPagina.set(pagina, data.items);
      if (data.ultimoDoc) {
        this.ultimoDocPorPagina.set(pagina, data.ultimoDoc);
      } else {
        this.ultimoDocPorPagina.delete(pagina);
      }
    });
  }

  async irAPagina(n: number, forzar = false): Promise<void> {
    const paginaPrevia = this.paginaActual;
    try {
      if (this.totalPaginas === 0) {
        return;
      }
      if (n < 1 || n > this.totalPaginas) {
        return;
      }
      if (!forzar && n === this.paginaActual) {
        return;
      }

      if (this.enModoCliente) {
        this.aplicarPaginaCliente(n);
        return;
      }

      if (!forzar && this.itemsPorPagina.has(n)) {
        this.normativasFiltradas = this.itemsPorPagina.get(n)!;
        this.paginaActual = n;
        return;
      }

      this.cargandoListado = true;
      try {
        if (n === this.totalPaginas && this.totalPaginas > 1) {
          const ultima = await this.normativaService.obtenerUltimaPagina(
            this.TAMANO_PAGINA,
            this.totalRegistros,
            this.totalPaginas
          );
          this.aplicarPagina(n, ultima.items, ultima.ultimoDoc);
          return;
        }

        if (n === 1) {
          const primera = await this.normativaService.obtenerNormativasPagina(
            this.TAMANO_PAGINA,
            null
          );
          this.aplicarPagina(n, primera.items, primera.ultimoDoc);
          return;
        }

        if (
          !forzar &&
          n === this.paginaActual + 1 &&
          this.ultimoDocPorPagina.has(n - 1)
        ) {
          const { items, ultimoDoc } = await this.normativaService.obtenerNormativasPagina(
            this.TAMANO_PAGINA,
            this.ultimoDocPorPagina.get(n - 1)!
          );
          this.aplicarPagina(n, items, ultimoDoc);
          return;
        }

        const { pagina: paginaAncla, cursor: cursorAncla } =
          this.paginaAnclaMasCercana(n);
        const paginas = await this.normativaService.obtenerRangoPaginas(
          cursorAncla,
          paginaAncla,
          n,
          this.TAMANO_PAGINA
        );
        this.guardarRangoPaginas(paginas);

        const destino = paginas.get(n);
        if (destino) {
          this.normativasFiltradas = destino.items;
          this.paginaActual = n;
        }
      } finally {
        this.cargandoListado = false;
      }
    } finally {
      // La URL debe reflejar la página mostrada (también al restaurar desde ella).
      if (this.paginaActual !== paginaPrevia) {
        this.sincronizarUrl();
      }
    }
  }

  paginaAnterior(): void {
    void this.irAPagina(this.paginaActual - 1);
  }

  paginaSiguiente(): void {
    void this.irAPagina(this.paginaActual + 1);
  }

  get elementosPaginacion(): ElementoPaginacion[] {
    const total = this.totalPaginas;
    const cur = this.paginaActual;
    const out: ElementoPaginacion[] = [];
    if (total <= 0) {
      return out;
    }
    if (total <= 9) {
      for (let i = 1; i <= total; i++) {
        out.push({ tipo: 'pagina', num: i });
      }
      return out;
    }
    const pushPagina = (n: number) => out.push({ tipo: 'pagina', num: n });
    const pushEllipsis = () => {
      const last = out[out.length - 1];
      if (last?.tipo === 'ellipsis') {
        return;
      }
      out.push({ tipo: 'ellipsis' });
    };

    pushPagina(1);
    const start = Math.max(2, cur - 2);
    const end = Math.min(total - 1, cur + 2);
    if (start > 2) {
      pushEllipsis();
    }
    for (let i = start; i <= end; i++) {
      pushPagina(i);
    }
    if (end < total - 1) {
      pushEllipsis();
    }
    pushPagina(total);
    return out;
  }

  buscar(_valor: string): void {
    clearTimeout(this.debounceBusqueda);
    this.debounceBusqueda = setTimeout(() => {
      void this.aplicarListadoCliente().then(() => this.sincronizarUrl());
    }, 300);
  }

  private aplicarPaginaCliente(n: number): void {
    this.paginaActual = n;
    const inicio = (n - 1) * this.TAMANO_PAGINA;
    this.normativasFiltradas = this.resultadosBusqueda.slice(
      inicio,
      inicio + this.TAMANO_PAGINA
    );
  }

  private async salirModoCliente(): Promise<void> {
    this.normativasTodasCache = null;
    this.resultadosBusqueda = [];
    await this.inicializarListado(false);
  }

  /**
   * Pipeline único en cliente: búsqueda de texto + filtros (AND) sobre el
   * listado completo cacheado, paginado con `slice()`. `paginaSolicitada`
   * permite restaurar una página concreta (default: vuelve a la 1).
   */
  private async aplicarListadoCliente(paginaSolicitada = 1): Promise<void> {
    if (!this.enModoCliente) {
      await this.salirModoCliente();
      return;
    }

    const necesitaFetch = this.normativasTodasCache === null;
    if (necesitaFetch) {
      this.cargandoListado = true;
    }
    try {
      if (necesitaFetch) {
        this.normativasTodasCache =
          await this.normativaService.obtenerTodasNormativasListado();
      }
      this.resultadosBusqueda = filtrarListado(
        this.normativasTodasCache!,
        this.busqueda,
        n => [n.titulo, n.numero],
        [
          this.filtroTipo == null ? null : (n: any) =>
            n.tipoId === this.filtroTipo,
          this.filtroArchivo == null ? null : (n: any) =>
            !!n.urlArchivo === (this.filtroArchivo === 'con')
        ]
      );
      this.totalRegistros = this.resultadosBusqueda.length;
      this.totalPaginas =
        this.totalRegistros === 0
          ? 0
          : Math.ceil(this.totalRegistros / this.TAMANO_PAGINA);
      if (this.totalPaginas > 0) {
        const pagina = Math.min(Math.max(paginaSolicitada, 1), this.totalPaginas);
        this.aplicarPaginaCliente(pagina);
      } else {
        this.paginaActual = 1;
        this.normativasFiltradas = [];
      }
      // La barra de acciones no debe apuntar a una fila que ya no está.
      this.filaSeleccionada = -1;
    } catch (e) {
      console.error(e);
      this.resultadosBusqueda = [];
      this.totalRegistros = 0;
      this.totalPaginas = 0;
      this.normativasFiltradas = [];
    } finally {
      if (necesitaFetch) {
        this.cargandoListado = false;
      }
    }
  }

  cambiarFiltroTipo(valor: string | null): void {
    this.filtroTipo = valor;
    void this.aplicarListadoCliente().then(() => this.sincronizarUrl());
  }

  cambiarFiltroArchivo(valor: string | null): void {
    this.filtroArchivo = valor;
    void this.aplicarListadoCliente().then(() => this.sincronizarUrl());
  }

  limpiarFiltros(): void {
    clearTimeout(this.debounceBusqueda);
    this.busqueda = '';
    this.filtroTipo = null;
    this.filtroArchivo = null;
    void this.salirModoCliente().then(() => this.sincronizarUrl());
  }

  /** Estado del listado para serializarlo en los query params de la URL. */
  private estadoUrl(): EstadoFiltrosUrl {
    return {
      q: this.busqueda || null,
      tipo: this.filtroTipo,
      archivo: this.filtroArchivo,
      pagina: this.paginaActual > 1 ? this.paginaActual : null
    };
  }

  private sincronizarUrl(): void {
    this.filtrosUrl.escribir(this.route, ESQUEMA_URL, this.estadoUrl());
  }

  borrarNormativaFB(normativa: any): void {
    this.normativaService.borrarNormativa(normativa.id).then(async () => {
      this.mensajesService.mostrarMensaje("success", "Normativa borrada con éxito", undefined);
      await this.recargarTrasBorrado();
    });
  }

  private async recargarTrasBorrado(): Promise<void> {
    this.normativasTodasCache = null;
    if (this.enModoCliente) {
      const paginaPrevia = this.paginaActual;
      await this.aplicarListadoCliente();
      if (this.totalPaginas > 0) {
        const pagina = Math.min(paginaPrevia, this.totalPaginas);
        this.aplicarPaginaCliente(pagina);
      }
      this.sincronizarUrl();
      return;
    }

    this.cargandoListado = true;
    try {
      this.totalRegistros = await this.normativaService.contarNormativas();
      this.totalPaginas =
        this.totalRegistros === 0 ? 0 : Math.ceil(this.totalRegistros / this.TAMANO_PAGINA);
      if (this.totalPaginas === 0) {
        this.paginaActual = 1;
        this.normativasFiltradas = [];
        this.ultimoDocPorPagina.clear();
        this.itemsPorPagina.clear();
      } else {
        if (this.paginaActual > this.totalPaginas) {
          this.paginaActual = this.totalPaginas;
        }
        this.ultimoDocPorPagina.clear();
        this.itemsPorPagina.clear();
        await this.irAPagina(this.paginaActual, true);
      }
    } catch (e) {
      console.error(e);
    } finally {
      this.cargandoListado = false;
      this.sincronizarUrl();
    }
  }

  borrar(normativa: any): void {

    if (confirm(`¿Desea eliminar la normativa "${this.truncarTexto.transform(normativa.titulo, 68, true)}"?`)) {
      this.borrarNormativaFB(normativa);
    }
  }

  nombreTipo(id: any): string {
    const tipo = this.tipos.find(t => t.id === id);

    if (tipo) {
      return tipo.nombre;
    }
    return "Desconocido";
  }

  seleccionarFila(event: Event, index: number) {
    event.stopPropagation();
    const isChecked = (event.target as HTMLInputElement).checked;

    if (isChecked) {
      this.filaSeleccionada = index;
    } else {
      this.filaSeleccionada = -1;
    }
  }

  verNormativa(index: number) {
    const normativa = this.normativasFiltradas[index];
    this.router.navigate([`/normativas/ver/${normativa.id}`]);
  }

  editarFila() {
    if (this.filaSeleccionada !== -1) {
      const normativa = this.normativasFiltradas[this.filaSeleccionada];
      this.router.navigate([`/normativas/editar/${normativa.id}`]);
    }
  }

  borrarFila() {
    if (this.filaSeleccionada !== -1) {
      const normativa = this.normativasFiltradas[this.filaSeleccionada];
      this.borrar(normativa);
      this.filaSeleccionada = -1;
    }
  }

}
