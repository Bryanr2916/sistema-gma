import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';

import { AdminRoutingModule } from './admin-routing.module';
import { IndexComponent } from './riesgos-ambientales/index/index.component';
import { ViewComponent } from './riesgos-ambientales/view/view.component';
import { AdminPermisosIndexComponent } from './permisos/index/index.component';
import { AdminPermisosCreateComponent } from './permisos/create/create.component';
import { AdminPermisosViewComponent } from './permisos/view/view.component';
import { AdminPermisosEditComponent } from './permisos/edit/edit.component';
import { AdminBackupsComponent } from './backups/backups.component';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { ShareModule } from '../share/share.module';

@NgModule({
  declarations: [
    IndexComponent,
    ViewComponent,
    AdminPermisosIndexComponent,
    AdminPermisosCreateComponent,
    AdminPermisosViewComponent,
    AdminPermisosEditComponent,
    AdminBackupsComponent
  ],
  imports: [
    CommonModule,
    AdminRoutingModule,
    FormsModule,
    ReactiveFormsModule,
    ShareModule
  ]
})
export class AdminModule { }
