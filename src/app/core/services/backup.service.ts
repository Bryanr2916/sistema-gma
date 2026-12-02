import { Injectable } from '@angular/core';
import { Functions, httpsCallable } from '@angular/fire/functions';

export interface ArchivoBackup {
  nombre: string;
  bytes: number;
}

export interface ColeccionBackup {
  nombre: string;
  documentos: number;
  bytes: number;
}

export interface BackupInfo {
  carpeta: string;
  version: number;
  fecha: string;
  origen: 'manual' | 'programado';
  proyecto: string;
  totalDocumentos: number;
  colecciones: ColeccionBackup[];
  archivos: ArchivoBackup[];
}

@Injectable({
  providedIn: 'root'
})
export class BackupService {

  constructor(private functions: Functions) {}

  /** Genera un backup completo de Firestore. El servidor valida adminSistema. */
  async generarBackup(entorno: 'prod' | 'dev'): Promise<BackupInfo> {
    const generar = httpsCallable<{ entorno: string }, BackupInfo>(this.functions, 'generarBackup');
    const resultado = await generar({ entorno });
    return resultado.data;
  }

  /** Lista los backups existentes con su manifiesto. El servidor valida adminSistema. */
  async listarBackups(entorno: 'prod' | 'dev'): Promise<BackupInfo[]> {
    const listar = httpsCallable<{ entorno: string }, BackupInfo[]>(this.functions, 'listarBackups');
    const resultado = await listar({ entorno });
    return resultado.data;
  }
}
