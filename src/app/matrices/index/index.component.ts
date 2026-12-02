import { Component, OnDestroy, OnInit } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { TIPOS_USUARIO } from 'src/app/core/services/constantes';
import {
  EsquemaFiltrosUrl,
  EstadoFiltrosUrl,
  FiltrosUrlService,
  textoEstado
} from 'src/app/core/services/filtros-url.service';
import { EmpresasService } from 'src/app/core/services/empresas.service';
import { MatricesService } from 'src/app/core/services/matrices.service';
import { MensajesService } from 'src/app/core/services/mensajes.service';
import { UsuarioService } from 'src/app/core/services/usuario.service';
import { filtrarListado } from 'src/app/core/utils/filtros';

/** Query params que persisten el estado de este listado en la URL. */
const ESQUEMA_URL: EsquemaFiltrosUrl = {
  q: { tipo: 'string' },
  articulos: { tipo: 'string', opciones: ['con', 'sin'] }
};

@Component({
  selector: 'app-index',
  templateUrl: './index.component.html',
  styleUrls: ['./index.component.scss']
})
export class IndexComponent implements OnInit, OnDestroy {
  tiposUsuario = TIPOS_USUARIO;
  cargando = true;
  datosListos = false;
  logoListo = false;
  busqueda = "";
  empresas:any[] = [];
  matricesTodas:any[] = [];
  matricesFiltradas:any[] = [];
  articulosAplicables: any[] = [];
  ths = ["#","Título","Normativas"];
  usuario: any = { };
  /** Opciones del filtro de artículos aplicables (estáticas). */
  opcionesArticulos = [
    { key: 'con', label: 'Con artículos aplicables' },
    { key: 'sin', label: 'Sin artículos aplicables' }
  ];
  /** Filtro de artículos aplicables: null = "Todos". */
  filtroArticulos: string | null = null;
  filaSeleccionada = -1;
  esLector = false;

  constructor(
    private titleService: Title,
    private empresasService: EmpresasService,
    private matricesService: MatricesService,
    private usuarioService: UsuarioService,
    private mensajesService: MensajesService,
    private router: Router,
    private route: ActivatedRoute,
    private filtrosUrl: FiltrosUrlService
  ) { }

  ngOnInit(): void {
    this.titleService.setTitle("GMA Sistema - Matrices");
    // Restaura filtros y búsqueda guardados en la URL (refresh / deep-link).
    const estado = this.filtrosUrl.leer(this.route, ESQUEMA_URL);
    this.busqueda = (textoEstado(estado, 'q') ?? '').trim();
    this.filtroArticulos = textoEstado(estado, 'articulos');
    this.empresasService.obtenerEmpresas().subscribe(datos => {
      this.empresas = datos;
      this.cargarUsuario();
    });
  }

  ngOnDestroy() {
    this.filtrosUrl.cancelar();
  }

  async cargarUsuario() {
    this.usuarioService.usuarioActual().subscribe(usuario => {
      this.usuario = usuario;
      this.esLector = this.usuario.tipo === TIPOS_USUARIO.lector;
      this.cargarMatrices();
    });
  }

  async cargarMatrices() {
    this.matricesService.obtenerMatrices().subscribe(async datos => {
      this.matricesTodas = datos.filter(matriz => matriz.empresa === this.usuario.empresaId);
      this.articulosAplicables = (await this.matricesService.obtenerArticulosAplicables()).docs.map((value) => { return {id: value.id, ...value.data() };});
      // El pipeline depende de `articulosAplicables`: se aplica cuando ambas cargas están listas.
      this.aplicarListado();
      this.sincronizarUrl();
      this.datosListos = true;
      this.verificarListo();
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

  nombreEmpresa (id: string) {
    return this.empresas.find(emp => emp.id === id).nombre
  }

  obtenerCantidadArticulosAplicables(matrizId: string) {
    return this.articulosAplicables.filter(aa => {
      return aa.matrizId === matrizId;
    }).length;
  }

  buscar(event: any) {
    this.busqueda = event;
    this.aplicarListado();
    this.filtrosUrl.escribirBusqueda(this.route, ESQUEMA_URL, this.estadoUrl());
  }

  /** Pipeline único: búsqueda de texto + filtros (AND) sobre el listado completo. */
  private aplicarListado(): void {
    this.matricesFiltradas = filtrarListado(
      this.matricesTodas,
      this.busqueda,
      matriz => [matriz.titulo],
      [
        this.filtroArticulos == null ? null : (matriz: any) =>
          (this.obtenerCantidadArticulosAplicables(matriz.id) > 0) === (this.filtroArticulos === 'con')
      ]
    );
    // La barra de acciones no debe apuntar a una fila que ya no está.
    this.filaSeleccionada = -1;
  }

  cambiarFiltroArticulos(valor: string | null): void {
    this.filtroArticulos = valor;
    this.aplicarListado();
    this.sincronizarUrl();
  }

  limpiarFiltros(): void {
    this.busqueda = '';
    this.filtroArticulos = null;
    this.aplicarListado();
    this.sincronizarUrl();
  }

  get hayFiltrosActivos(): boolean {
    return !!this.busqueda || this.filtroArticulos != null;
  }

  /** Estado del listado para serializarlo en los query params de la URL. */
  private estadoUrl(): EstadoFiltrosUrl {
    return {
      q: this.busqueda || null,
      articulos: this.filtroArticulos
    };
  }

  private sincronizarUrl(): void {
    this.filtrosUrl.escribir(this.route, ESQUEMA_URL, this.estadoUrl());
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

  verMatriz(index: number) {
    const matriz = this.matricesFiltradas[index];
    this.router.navigate([`matrices/ver/${matriz.id}`]);
  }

  editarFila() {
    if (this.filaSeleccionada !== -1) {
      const matriz = this.matricesFiltradas[this.filaSeleccionada];
      this.router.navigate([`matrices/editar/${matriz.id}`]);
    }
  }

  borrarFila() {
    if (this.filaSeleccionada !== -1) {
      const matriz = this.matricesFiltradas[this.filaSeleccionada];
      if (confirm(`¿Desea eliminar la matriz "${matriz.titulo}"?`)) {
        this.matricesService.borrarMatriz(matriz.id).then(_ => {
          this.mensajesService.mostrarMensaje("success", "Matriz borrada con éxito", undefined);
        }).finally(() => {
          this.filaSeleccionada = -1;
        });
      }
    }
  }

  crearArticulosFila() {
    if (this.filaSeleccionada !== -1) {
      const matriz = this.matricesFiltradas[this.filaSeleccionada];
      this.router.navigate([`matrices/crear-articulos/${matriz.id}`]);
    }
  }

}
