import { CdkDrag, CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { Component, computed, inject, signal, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { PokemonInterface } from '@entities/pokemon';
import {
    FilterFolderResolved,
    FilterItem,
    FilterItemResolved,
    FilterListItemResolved,
} from '@repositories/filters-repository';
import { FiltersFacade } from '@repositories/filters-repository/filters.facade';
import { ClipboardService } from '@services/clipboard-service/clipboard-service';
import { ToastService } from '@shared/features/toast/toast.service';
import { ListPokemonPageStore } from '../list-pokemon-page/list-store/list-pokemon-page.store';
import { AddFilterPage } from './add-filter/add-filter.page';

@Component({
    selector: 'app-home',
    standalone: true,
    imports: [RouterLink, FormsModule, DragDropModule, RouterOutlet],
    templateUrl: './home.component.html',

    styleUrl: './home.component.css',
})
export class HomeComponent {
    private readonly _router: Router = inject(Router);
    protected readonly filtersFacade = inject(FiltersFacade);
    protected readonly keepStore = inject(ListPokemonPageStore);
    private readonly clipboardService = inject(ClipboardService);
    private readonly toastService = inject(ToastService);

    today = new Date();

    @ViewChild(AddFilterPage) addFilterComponent!: AddFilterPage;
    filterToEdit = signal<FilterItem | undefined>(undefined);

    getName(pokemon: PokemonInterface | string): string {
        if (!pokemon) return '';
        return typeof pokemon === 'string' ? pokemon : pokemon.name;
    }

    filters = this.filtersFacade.getFiltersResolved();
    readonly emptyDropListData: unknown[] = [];

    copyFilter(filter: FilterItemResolved) {
        const query = filter.query.replaceAll('\n', '');
        const preview = query.length > 50 ? query.slice(0, 50) + '…' : query;
        const message = `🏆 Filtre "${filter.label.capitalize()}" copié (${query.length} caractères)\n\n${preview}`;
        this.clipboardService.copyToClipboard(query, { message });
    }
    ngOnInit(): void {
        // this.getData();
    }

    editFilter(filter: FilterItemResolved) {
        this._router.navigate(['/filters/edit', filter.id]);
    }

    removeFilter(filter: FilterItemResolved): void {
        this.toastService
            .prepare('Confirmation', `Êtes-vous sûr de vouloir supprimer le filtre "${filter.label}" ?`)
            .showConfirmation(
                () => {
                    this.filtersFacade.removeFilter(filter);
                    this.toastService.prepare('✓ Supprimé', 'Filtre supprimé avec succès').showSuccess();
                },
                () => {
                    // Annulation, ne rien faire
                },
            );
    }

    editFolder(folder: FilterFolderResolved): void {
        this._router.navigate(['/filters/folder/edit', folder.id]);
    }

    removeFolder(folder: FilterFolderResolved): void {
        this.toastService
            .prepare('Confirmation', `Êtes-vous sûr de vouloir supprimer le dossier "${folder.label}" ?`)
            .showConfirmation(
                () => {
                    this.filtersFacade.removeFolder(folder.id);
                    this.toastService.prepare('✓ Supprimé', 'Dossier supprimé avec succès').showSuccess();
                },
                () => {
                    // Annulation, ne rien faire
                },
            );
    }

    connectedFolderIds = computed(() => [
        'root',
        ...this.filters()
            .filter((entry): entry is FilterFolderResolved => entry.type === 'folder' && entry.isOpen)
            .map((folder) => 'folder-' + folder.id),
    ]);

    toggleFolder(folder: FilterFolderResolved): void {
        this.filtersFacade.toggleFolder(folder);
    }

    onRootDrop(event: CdkDragDrop<FilterListItemResolved[]>): void {
        if (event.previousContainer === event.container) {
            this.filtersFacade.reorderRoot(event.previousIndex, event.currentIndex);
        } else {
            const movedFilter = event.item.data as FilterItemResolved;
            this.filtersFacade.moveFilter(movedFilter.id, null, event.currentIndex);
        }
    }

    onFolderDrop(event: CdkDragDrop<FilterItemResolved[]>, folderId: string): void {
        if (event.previousContainer === event.container) {
            this.filtersFacade.reorderInFolder(folderId, event.previousIndex, event.currentIndex);
        } else {
            const movedFilter = event.item.data as FilterItemResolved;
            this.filtersFacade.moveFilter(movedFilter.id, folderId, event.currentIndex);
        }
    }

    folderEntries = computed(() => this.filters().filter((e): e is FilterFolderResolved => e.type === 'folder'));

    rootFilterEntries = computed(() => this.filters().filter((e): e is FilterItemResolved => e.type === 'filter'));

    connectedFilterIds = computed(() => [
        'filters-root',
        ...this.folderEntries().flatMap((folder) => [
            'folder-header-' + folder.id,
            ...(folder.isOpen ? ['folder-' + folder.id] : []),
        ]),
    ]);

    onlyFilterPredicate = (drag: CdkDrag<FilterListItemResolved>) => drag.data.type !== 'folder';

    onFoldersDrop(event: CdkDragDrop<FilterFolderResolved[]>): void {
        this.filtersFacade.reorderFolders(event.previousIndex, event.currentIndex);
    }

    onRootFiltersDrop(event: CdkDragDrop<FilterItemResolved[]>): void {
        if (event.previousContainer === event.container) {
            this.filtersFacade.reorderRootFilters(event.previousIndex, event.currentIndex);
        } else {
            const movedFilter = event.item.data as FilterItemResolved;
            this.filtersFacade.moveFilter(movedFilter.id, null, event.currentIndex);
        }
    }

    onFolderHeaderDrop(event: CdkDragDrop<unknown[]>, folderId: string): void {
        const movedFilter = event.item.data as FilterItemResolved;
        this.filtersFacade.moveFilter(movedFilter.id, folderId, 0);
    }
}
