import { computed, inject, Injectable, Signal } from '@angular/core';
import { ListPokemonRepository } from '@repositories/list-pokemon-repository/list-pokemon.repository';
import { PokemonRepository } from '@repositories/pokemon/pokemon.repository';
import { FilterService } from '@services/filter-service/filter-service';
import { localStorageSignal } from '@shared/utils/utils';
import {
    FilterFolder,
    FilterFolderResolved,
    FilterItem,
    FilterItemResolved,
    FilterListItemResolved,
    FilterQuery,
    ListCondition,
} from './filter.model';
import { FiltersRepository } from './filters.repository';

@Injectable({ providedIn: 'root' })
export class FiltersFacade {
    private readonly _filterService = inject(FilterService);
    private readonly _filtersRepository = inject(FiltersRepository);
    private readonly _listRepository = inject(ListPokemonRepository);
    private readonly _pokemonRepository = inject(PokemonRepository);

    // Préférence d'affichage, par appareil : ne passe plus par la base
    private readonly _folderOpen = localStorageSignal<Record<string, boolean>>('FILTER_FOLDERS_OPEN_KEY', {});

    /** Listes et données Pokémon chargées : les filtres sont fiables et copiables. */
    readonly ready = computed(
        () => this._listRepository.ready() && !this._pokemonRepository.allDifferentFormPokemonsSetting.isLoading(),
    );

    private readonly _resolvedFilters = computed<FilterListItemResolved[]>(() => {
        const list = this._filtersRepository.getFilters()();
        const folderOpen = this._folderOpen();
        const ready = this.ready();

        const resolve = (item: FilterItem): FilterItemResolved => {
            const isCompletelyResolved = !this.needsLists(item.query) || ready;
            return {
                type: 'filter',
                id: item.id,
                label: item.label,
                query: this.resolveQuery(item.query, isCompletelyResolved),
                isCompletelyResolved,
            };
        };

        return list.map((item) =>
            item.type === 'folder'
                ? {
                      type: 'folder' as const,
                      id: item.id,
                      label: item.label,
                      isOpen: folderOpen[item.id] ?? item.isOpen ?? true,
                      children: item.children.map(resolve),
                  }
                : resolve(item),
        );
    });

    private needsLists(query: FilterQuery | string): query is FilterQuery {
        return typeof query !== 'string' && (query.lists?.items.length ?? 0) > 0;
    }

    private resolveQuery(query: FilterQuery | string, ready: boolean): string {
        if (typeof query === 'string') return query;
        // Avant le chargement, on n'essaie pas de résoudre : le résultat serait faux
        if (!ready || !query.lists || query.lists.items.length === 0) return query.prefix;

        const pokemons = this._filterService.simplifyPokemonSync(query.lists).sortAsc('dexNumber');
        const pokemonFilter = this._filterService.buildAllPokemon(pokemons);
        return pokemonFilter ? `${query.prefix} ${pokemonFilter}` : query.prefix;
    }

    /**
     * Convertit une structure ListCondition récursive en string
     * (À implémenter plus tard)
     */
    private resolveListCondition(condition: ListCondition): string {
        // TODO: Implémenter la résolution récursive
        return '';
    }

    // ---------- API publique ----------

    isFilterResolving(_filterId: string): boolean {
        return !this.ready();
    }

    getFiltersResolved(): Signal<FilterListItemResolved[]> {
        return this._resolvedFilters;
    }

    getFilterById(id: string): FilterItem | undefined {
        return this._filtersRepository.getFilterById(id);
    }

    addFilter(filter: Omit<FilterItem, 'id'>): void {
        this._filtersRepository.addFilter(filter);
    }

    updateFilter(filter: FilterItem): void {
        this._filtersRepository.updateFilter(filter);
    }

    removeFilter(filter: FilterItemResolved | FilterItem): void {
        this._filtersRepository.removeFilter(filter);
    }

    removeFilterByLabel(label: string): void {
        this._filtersRepository.removeFilterByLabel(label);
    }

    addFolder(label: string): void {
        this._filtersRepository.addFolder(label);
    }

    toggleFolder(folder: FilterFolderResolved): void {
        this._folderOpen.update((state) => ({ ...state, [folder.id]: !folder.isOpen }));
    }

    removeFolder(id: string): void {
        this._filtersRepository.removeFolder(id);
    }

    moveFilter(filterId: string, targetFolderId: string | null, newIndex: number): void {
        this._filtersRepository.moveFilter(filterId, targetFolderId, newIndex);
    }

    reorderRoot(fromIndex: number, toIndex: number): void {
        this._filtersRepository.reorderRoot(fromIndex, toIndex);
    }

    reorderInFolder(folderId: string, fromIndex: number, toIndex: number): void {
        this._filtersRepository.reorderInFolder(folderId, fromIndex, toIndex);
    }

    getFolderById(id: string): FilterFolder | undefined {
        return this._filtersRepository.getFolderById(id);
    }

    updateFolder(id: string, newFolder: { label: string }) {
        this._filtersRepository.updateFolder(id, newFolder);
    }

    reorderFolders(fromIndex: number, toIndex: number): void {
        this._filtersRepository.reorderFolders(fromIndex, toIndex);
    }

    reorderRootFilters(fromIndex: number, toIndex: number): void {
        this._filtersRepository.reorderRootFilters(fromIndex, toIndex);
    }
}
