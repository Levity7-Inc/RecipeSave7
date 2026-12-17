import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ScanService } from './scan.service';

@Component({
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  selector: 'app-root',
  styleUrl: './app.scss',
  templateUrl: './app.html',
})
export class App {
  protected readonly scans = inject(ScanService);
  protected readonly tabs = [
    { path: '/capture', label: 'Capture' },
    { path: '/review', label: 'Review' },
    { path: '/library', label: 'Library' },
    { path: '/settings', label: 'Settings' },
  ];
}
