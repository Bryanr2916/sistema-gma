import { Component, OnInit } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Storage, getDownloadURL, ref } from '@angular/fire/storage';
import { BackupInfo, BackupService } from 'src/app/core/services/backup.service';
import { MensajesService } from 'src/app/core/services/mensajes.service';
import { esModoPruebas } from 'src/app/core/entorno-datos';

@Component({
  selector: 'app-admin-backups',
  templateUrl: './backups.component.html'
})
export class AdminBackupsComponent implements OnInit {

  cargando = true;
  generando = false;
  /** true si la última carga de la lista falló (distingue de "lista vacía"). */
  errorCarga = false;
  backups: BackupInfo[] = [];
  /** Carpeta cuya lista de archivos está visible. */
  carpetaAbierta: string | null = null;
  /** Carpeta que se está empaquetando en ZIP (muestra el spinner). */
  zipEnCurso: string | null = null;
  /** URLs de descarga resueltas, por "carpeta/archivo". */
  private urls: Map<string, string> = new Map();

  constructor(
    private titleService: Title,
    private backupService: BackupService,
    private mensajes: MensajesService,
    private storage: Storage
  ) { }

  ngOnInit(): void {
    this.titleService.setTitle('GMA Sistema - Backups');
    this.cargarBackups();
  }

  /** Entorno de datos activo (prod o -dev), igual que en el resto de la app. */
  private get entorno(): 'prod' | 'dev' {
    return esModoPruebas() ? 'dev' : 'prod';
  }

  async cargarBackups(): Promise<void> {
    this.cargando = true;
    try {
      this.backups = await this.backupService.listarBackups(this.entorno);
      this.errorCarga = false;
      this.carpetaAbierta = null;
      this.urls.clear();
    } catch (e: any) {
      this.errorCarga = true;
      this.mensajes.mostrarMensaje('error', e?.message ?? 'No se pudieron cargar los backups.', 'Error');
    } finally {
      this.cargando = false;
    }
  }

  async generarBackup(): Promise<void> {
    if (this.generando) return;
    this.generando = true;
    try {
      const resultado = await this.backupService.generarBackup(this.entorno);
      this.mensajes.mostrarMensaje(
        'success',
        `${resultado.totalDocumentos} documentos respaldados en ${resultado.colecciones.length} colecciones.`,
        'Backup completado'
      );
      await this.cargarBackups();
    } catch (e: any) {
      this.mensajes.mostrarMensaje('error', e?.message ?? 'No se pudo generar el backup.', 'Error');
    } finally {
      this.generando = false;
    }
  }

  /** Muestra u oculta los archivos de un backup (resuelve sus URLs al abrir). */
  async alternarArchivos(backup: BackupInfo): Promise<void> {
    if (this.carpetaAbierta === backup.carpeta) {
      this.carpetaAbierta = null;
      return;
    }

    this.carpetaAbierta = backup.carpeta;
    await Promise.all(backup.archivos.map(archivo => this.obtenerUrl(backup, archivo.nombre)));
  }

  /**
   * Descarga todos los archivos del backup (jsonl + manifiesto) en un solo ZIP,
   * generado en el navegador con JSZip (se carga bajo demanda).
   */
  async descargarTodo(backup: BackupInfo): Promise<void> {
    if (this.zipEnCurso) return;
    this.zipEnCurso = backup.carpeta;

    try {
      // JSZip es CJS: webpack lo expone en `.default`, otros bundlers devuelven
      // el valor directo — se cubren ambos casos.
      const modulo = await import('jszip');
      const JSZip = ((modulo as any).default ?? modulo) as typeof modulo;
      const zip = new JSZip();
      const nombres = [...backup.archivos.map(archivo => archivo.nombre), 'manifest.json'];

      await Promise.all(nombres.map(async (nombre) => {
        const url = await this.obtenerUrl(backup, nombre);
        if (!url) throw new Error(`No se pudo obtener la URL de ${nombre}`);

        const respuesta = await fetch(url);
        if (!respuesta.ok) throw new Error(`Error al descargar ${nombre} (${respuesta.status})`);

        zip.file(nombre, await respuesta.blob());
      }));

      const contenido = await zip.generateAsync({ type: 'blob' });
      this.descargarBlob(contenido, `backup-${backup.carpeta}.zip`);
    } catch (e: any) {
      this.mensajes.mostrarMensaje('error', e?.message ?? 'No se pudo generar el ZIP.', 'Error');
    } finally {
      this.zipEnCurso = null;
    }
  }

  abrirArchivo(backup: BackupInfo, nombre: string): void {
    const url = this.urls.get(this.clave(backup, nombre));
    if (url) {
      window.open(url, '_blank');
    } else {
      this.mensajes.mostrarMensaje('error', 'No se pudo obtener la descarga del archivo.', 'Error');
    }
  }

  async descargarManifiesto(backup: BackupInfo): Promise<void> {
    const url = await this.obtenerUrl(backup, 'manifest.json');

    if (url) {
      window.open(url, '_blank');
    } else {
      this.mensajes.mostrarMensaje('error', 'No se pudo obtener la descarga del manifiesto.', 'Error');
    }
  }

  /** Tamaño total de un backup (suma de sus archivos). */
  totalBytes(backup: BackupInfo): number {
    return backup.archivos.reduce((total, archivo) => total + archivo.bytes, 0);
  }

  formatoBytes(bytes: number): string {
    if (!bytes) return '0 B';
    const unidades = ['B', 'KB', 'MB', 'GB'];
    const indice = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), unidades.length - 1);
    return `${(bytes / Math.pow(1024, indice)).toFixed(indice === 0 ? 0 : 1)} ${unidades[indice]}`;
  }

  /** URL de descarga de un archivo del backup, cacheada ('' si falló). */
  private async obtenerUrl(backup: BackupInfo, nombre: string): Promise<string> {
    const clave = this.clave(backup, nombre);
    const existente = this.urls.get(clave);
    if (existente !== undefined) return existente;

    try {
      const url = await getDownloadURL(ref(this.storage, this.ruta(backup, nombre)));
      this.urls.set(clave, url);
      return url;
    } catch {
      this.urls.set(clave, '');
      return '';
    }
  }

  /** Dispara la descarga de un blob generado en memoria. */
  private descargarBlob(blob: Blob, nombreArchivo: string): void {
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombreArchivo;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private ruta(backup: BackupInfo, nombre: string): string {
    return `backups/firestore/${backup.carpeta}/${nombre}`;
  }

  private clave(backup: BackupInfo, nombre: string): string {
    return `${backup.carpeta}/${nombre}`;
  }
}
