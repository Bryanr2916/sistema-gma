import { Component, OnDestroy, OnInit } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import {
  EsquemaFiltrosUrl,
  EstadoFiltrosUrl,
  FiltrosUrlService,
  textoEstado
} from 'src/app/core/services/filtros-url.service';
import { MensajesService } from 'src/app/core/services/mensajes.service';
import { TiposNormativasService } from 'src/app/core/services/tipos-normativas.service';

/** Query params que persisten el estado de este listado en la URL. */
const ESQUEMA_URL: EsquemaFiltrosUrl = {
  q: { tipo: 'string' }
};

@Component({
  selector: 'app-index',
  templateUrl: './index.component.html',
  styleUrls: ['./index.component.scss']
})
export class IndexComponent implements OnInit, OnDestroy {
  
  cargando = true;
  busqueda = "";
  tiposTodos:any[] = [];
  tiposFiltrados:any[] = [];
  ths = ["#","Tipos de Normativas"];
  filaSeleccionada = -1;

  constructor(private titleService: Title, private tiposService: TiposNormativasService,
    private mensajesService: MensajesService, private router: Router,
    private route: ActivatedRoute, private filtrosUrl: FiltrosUrlService) { }

  ngOnInit(): void {
    this.titleService.setTitle("GMA Sistema - Tipos de normativas");
    // Restaura la búsqueda guardada en la URL (refresh / deep-link).
    this.busqueda = (textoEstado(this.filtrosUrl.leer(this.route, ESQUEMA_URL), 'q') ?? '').trim();
    this.tiposService.obtenerTipos().subscribe(datos => {
      this.tiposTodos = datos;
      this.aplicarListado();
      this.sincronizarUrl();
      this.cargando = false;
    });
  }

  ngOnDestroy() {
    this.filtrosUrl.cancelar();
  }

  buscar(event: any) {
    this.busqueda = event;
    this.aplicarListado();
    this.filtrosUrl.escribirBusqueda(this.route, ESQUEMA_URL, this.estadoUrl());
  }

  /** Pipeline único: búsqueda de texto sobre el listado completo. */
  private aplicarListado(): void {
    const busquedaMinuscuala = this.busqueda.toLowerCase();
    this.tiposFiltrados = this.tiposTodos.filter(tipo =>
      tipo.nombre.toLowerCase().includes(busquedaMinuscuala));
    // La barra de acciones no debe apuntar a una fila que ya no está.
    this.filaSeleccionada = -1;
  }

  /** Estado del listado para serializarlo en los query params de la URL. */
  private estadoUrl(): EstadoFiltrosUrl {
    return { q: this.busqueda || null };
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

  borrarFila() {
    if (this.filaSeleccionada !== -1) {
      const tipo = this.tiposFiltrados[this.filaSeleccionada];
      if (confirm(`¿Desea eliminar el tipo "${tipo.nombre}"?`)) {
        this.tiposService.borrarTipo(tipo.id).then(_ => {
          this.mensajesService.mostrarMensaje("success", "Tipo borrado con éxito", undefined);
        }).finally(() => {
          this.filaSeleccionada = -1;
        });
      }
    }
  }

  editarFila() {
    if (this.filaSeleccionada !== -1) {
      const tipo = this.tiposFiltrados[this.filaSeleccionada];
      this.router.navigate([`/tipos-normativas/editar/${tipo.id}`]);
    }
  }
}
