import { Routes } from '@angular/router';
import { StudioComponent } from './components/shell/studio.component';

export const routes: Routes = [
  { path: '', component: StudioComponent },
  { path: '**', redirectTo: '' },
];
