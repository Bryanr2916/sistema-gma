import { Component, OnDestroy, OnInit } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { ESTADOS_PERMISO, TIPOS_PERMISO } from 'src/app/core/services/constantes';
import {
  EsquemaFiltrosUrl,
  EstadoFiltrosUrl,
  FiltrosUrlService,
  textoEstado
} from 'src/app/core/services/filtros-url.service';
import { MensajesService } from 'src/app/core/services/mensajes.service';
import { PermisosService } from 'src/app/core/services/permisos.service';
import { UsuarioService } from 'src/app/core/services/usuario.service';
import { filtrarListado } from 'src/app/core/utils/filtros';

/** Query params que persisten el estado de este listado en la URL. */
const ESQUEMA_URL: EsquemaFiltrosUrl = {
  q: { tipo: 'string' },
  tipo: { tipo: 'string', opciones: TIPOS_PERMISO.map(t => t.key) },
  estado: { tipo: 'string', opciones: ESTADOS_PERMISO.map(e => e.key) },
  venc: { tipo: 'string', opciones: ['30', '60', '90', 'vencido'] }
};

@Component({
  selector: 'app-index',
  templateUrl: './index.component.html',
  styleUrls: ['./index.component.scss']
})
export class IndexComponent implements OnInit, OnDestroy {

  private unsubscribe?: () => void;
  empresaId = "";
  cargando = true;
  datosListos = false;
  logoListo = false;
  busqueda = "";
  ths = ["#", "Nombre", "Tipo", "Vence", "Días restantes", "Archivo", "Estado"];
  permisosTodos: any[] = [];
  permisosFiltrados: any[] = [];
  tipos: any[] = TIPOS_PERMISO;
  estados = ESTADOS_PERMISO;
  /** Opciones del filtro de vencimiento (las fechas se calculan con `diasRestantes`). */
  opcionesVencimiento = [
    { key: '30', label: 'Próximos 30 días' },
    { key: '60', label: 'Próximos 60 días' },
    { key: '90', label: 'Próximos 90 días' },
    { key: 'vencido', label: 'Ya vencidos' }
  ];
  /** Filtros del listado: null = "Todos". */
  filtroTipo: string | null = null;
  filtroEstado: string | null = null;
  filtroVencimiento: string | null = null;
  filaSeleccionada = -1;

  constructor(
    private titleService: Title,
    private permisosService: PermisosService,
    private usuarioService: UsuarioService,
    private mensajesService: MensajesService,
    private router: Router,
    private route: ActivatedRoute,
    private filtrosUrl: FiltrosUrlService
  ) { }

  ngOnInit(): void {
    this.titleService.setTitle("GMA Sistema - Permisos");
    // Restaura filtros y búsqueda guardados en la URL (refresh / deep-link).
    const estado = this.filtrosUrl.leer(this.route, ESQUEMA_URL);
    this.busqueda = (textoEstado(estado, 'q') ?? '').trim();
    this.filtroTipo = textoEstado(estado, 'tipo');
    this.filtroEstado = textoEstado(estado, 'estado');
    this.filtroVencimiento = textoEstado(estado, 'venc');
    this.usuarioService.usuarioActual().subscribe(usuario => {
      this.empresaId = usuario?.['empresaId'];

      this.unsubscribe =
        this.permisosService.obtenerPermisos(
          this.empresaId,
          permisos => {
            this.permisosTodos = permisos;
            // El snapshot puede dispararse tras borrar/crear: reaplica búsqueda y filtros.
            this.aplicarListado();
            this.sincronizarUrl();
            this.datosListos = true;
            this.verificarListo();
          }
        );
    });
  }

  onLogoListo(): void {
    this.logoListo = true;
    this.verificarListo();
  }

  private verificarListo(): void {
    if (this.datosListos && this.logoListo) {
      this.cargando = false;
    }
  }

  ngOnDestroy() {
    this.filtrosUrl.cancelar();
    this.unsubscribe?.();
  }

  buscar(event: any) {
    this.busqueda = event;
    this.aplicarListado();
    this.filtrosUrl.escribirBusqueda(this.route, ESQUEMA_URL, this.estadoUrl());
  }

  /** Pipeline único: búsqueda de texto + filtros (AND) sobre el listado completo. */
  private aplicarListado(): void {
    this.permisosFiltrados = filtrarListado(
      this.permisosTodos,
      this.busqueda,
      permiso => [permiso.nombre],
      [
        this.filtroTipo == null ? null : (permiso: any) => permiso.tipo === this.filtroTipo,
        this.filtroEstado == null ? null : (permiso: any) =>
          this.obtenerEstado(permiso.estado).key === this.filtroEstado,
        this.filtroVencimiento == null ? null : (permiso: any) =>
          this.pasaFiltroVencimiento(permiso, this.filtroVencimiento!)
      ]
    );
    // La barra de acciones no debe apuntar a una fila que ya no está.
    this.filaSeleccionada = -1;
  }

  private pasaFiltroVencimiento(permiso: any, filtro: string): boolean {
    const dias = this.diasRestantes(permiso.fechaVencimiento);
    if (filtro === 'vencido') {
      return dias < 0;
    }
    return dias >= 0 && dias <= Number(filtro);
  }

  cambiarFiltroTipo(valor: string | null): void {
    this.filtroTipo = valor;
    this.aplicarListado();
    this.sincronizarUrl();
  }

  cambiarFiltroEstado(valor: string | null): void {
    this.filtroEstado = valor;
    this.aplicarListado();
    this.sincronizarUrl();
  }

  cambiarFiltroVencimiento(valor: string | null): void {
    this.filtroVencimiento = valor;
    this.aplicarListado();
    this.sincronizarUrl();
  }

  limpiarFiltros(): void {
    this.busqueda = '';
    this.filtroTipo = null;
    this.filtroEstado = null;
    this.filtroVencimiento = null;
    this.aplicarListado();
    this.sincronizarUrl();
  }

  /** Estado del listado para serializarlo en los query params de la URL. */
  private estadoUrl(): EstadoFiltrosUrl {
    return {
      q: this.busqueda || null,
      tipo: this.filtroTipo,
      estado: this.filtroEstado,
      venc: this.filtroVencimiento
    };
  }

  private sincronizarUrl(): void {
    this.filtrosUrl.escribir(this.route, ESQUEMA_URL, this.estadoUrl());
  }

  get hayFiltrosActivos(): boolean {
    return !!this.busqueda || this.filtroTipo != null ||
      this.filtroEstado != null || this.filtroVencimiento != null;
  }

  diasRestantes(fechaVencimiento: string) {
    const hoy = new Date();
    const vencimiento = new Date(fechaVencimiento);

    hoy.setHours(12, 0, 0, 0);
    vencimiento.setHours(12, 0, 0, 0);

    const diferenciaMilisegundos = vencimiento.getTime() - hoy.getTime();

    const milisegundosPorDia = 1000 * 60 * 60 * 24;
    const dias = diferenciaMilisegundos / milisegundosPorDia;

    return Math.round(dias);
  }

  obtenerTipo(tipo: string) {
    const tipoActual = this.tipos.find(tp => tp.key === tipo);

    return tipoActual;
  }

  obtenerEstado(estado: string){
    const estadoActual = this.estados.find(es => es.key === estado);

    return estadoActual || this.estados[this.estados.length -1];
  }

  seleccionarFila(event: Event, index: number) {
    event.stopPropagation();
    const isChecked = (event.target as HTMLInputElement).checked;

    if (isChecked) {
      this.filaSeleccionada = index;
    } else {
      this.filaSeleccionada = -1
    }

  }

  borrarFila(){
    if (this.filaSeleccionada !== -1) {
      if (confirm("¿Desea borrar el permiso?")) {
        const permiso = this.permisosFiltrados[this.filaSeleccionada];
        
        this.permisosService.borrarPermiso(permiso.id).then(_ => {
          this.mensajesService.mostrarMensaje("success", "Permiso borrado con éxito", undefined);
        }).finally(() => {
          this.filaSeleccionada = -1;
        });
      }
    }
  }

  duplicarFila(){
    if (this.filaSeleccionada !== -1) {
      if (confirm("¿Desea duplicar el permiso?\nEl archivo adjunto no será duplicado")) {
        const permiso = {...this.permisosFiltrados[this.filaSeleccionada], urlArchivo: "", empresaId: this.empresaId};

        this.permisosService.crearPermiso(permiso).then(_ => {
          this.mensajesService.mostrarMensaje("success", "Permiso duplicado con éxito", undefined);
        }).finally(() => {
          this.filaSeleccionada = -1;
        });
      }
    }
  }

  editarFila() {
    if (this.filaSeleccionada !== -1) {
      const permiso = this.permisosFiltrados[this.filaSeleccionada];      
      
      this.router.navigate([`/permisos/editar/${permiso.id}`]);
    }
  }

  verPermiso(index: number) {
    const permiso = this.permisosFiltrados[index];
    this.router.navigate([`/permisos/ver/${permiso.id}`]);
  }
}
