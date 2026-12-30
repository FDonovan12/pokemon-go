import { computed, effect, inject, Injector, Signal, WritableSignal } from '@angular/core';
import { DEFAULT_SHOWN_FORMS, LabelEntry, ListLabel, ListSlug, ShownForms } from '@entities/label';
import { Base } from '@entities/pokemon';
import { patchState, signalStore, withComputed, withHooks, withMethods, withProps, withState } from '@ngrx/signals';
import { ListColor } from '@repositories/filters-repository';
import { ListPokemonRepository } from '@repositories/list-pokemon-repository/list-pokemon.repository';
import { PokemonRepository } from '@repositories/pokemon/pokemon.repository';
import { LocalStorageService } from '@services/local-storage-service/local-storage-service';
import { withPokemonSearch } from '@shared/features/pokemon-search/with-pokemon-search.feature';
import { ToastService } from '@shared/features/toast/toast.service';
import { localStorageSignal, persistToLocalStorage } from '@shared/utils/utils';

const LOCAL_STORAGE_KEEP = { label: 'veut garder', slug: 'pokemon-want-keep' } as LabelEntry;
const LAST_SELECTED_ENTRY_KEY = 'LAST_SELECTED_ENTRY_KEY';

const initialState = {
    listEntries: [] as LabelEntry[],
    selectedListEntry: { label: '', slug: '' } as LabelEntry,
};
export function exposed<S extends Record<string, WritableSignal<any>>>(sources: S) {
    const readonly = Object.fromEntries(
        Object.entries(sources).map(([name, source]) => [name, source.asReadonly()]),
    ) as { [K in keyof S]: Signal<ReturnType<S[K]>> };

    return { _writable: sources, ...readonly };
}
export const ListPokemonPageStore = signalStore(
    { providedIn: 'root' },
    withPokemonSearch<Base>(),
    withProps(() => ({
        _pokemonRepository: inject(PokemonRepository),
        _localStorageService: inject(LocalStorageService),
        _listPokemonRepository: inject(ListPokemonRepository),
        _toastService: inject(ToastService),
        _brush: localStorageSignal<ListColor>('BRUSH_LIST_POKEMON_KEY', 'green'),
    })),
    withProps((store) => ({
        brush: store._brush.asReadonly(),
    })),
    withState(initialState),
    withComputed((store) => ({
        selectedListKey: computed(() => store.selectedListEntry().slug),
        filteredPokemons: computed(() => store.resultSelected()),
        shownForms: computed((): ShownForms => ({ ...DEFAULT_SHOWN_FORMS, ...store.selectedListEntry().shownForms })),
    })),
    withComputed((store) => {
        console.log('selection');
        const selection = computed(() => store._listPokemonRepository.getSelectionSync(store.selectedListEntry()));
        const selectedPokemonWantKeep = computed(
            () =>
                store._listPokemonRepository
                    .getPokemonsForListSync(store.selectedListEntry(), 'both')
                    .toSet() as Set<Base>,
        );
        console.log(selection());
        console.log(selectedPokemonWantKeep());
        const actualListPokemonMap = computed(() =>
            [...selectedPokemonWantKeep()]
                .sortAsc((pokemon) => pokemon.dexNumber)
                .groupBy((pokemon) => pokemon.generation),
        );

        return { selection, selectedPokemonWantKeep, actualListPokemonMap };
    }),
    withMethods((store) => ({
        _persistListKeys: () => {
            const list = store.listEntries();
            store._listPokemonRepository.saveListKeys(list);
        },
    })),
    withMethods((store) => ({
        // unselectAll() {
        //     patchState(store, { selectedPokemonWantKeep: new Set<Base>() }); // TODO verify what this is it here
        // },
        setBrush(brush: ListColor) {
            store._brush.set(brush);
        },
        selectPokemon(pokemon: Base) {
            // if (store.selectedListEntry().isLocked) return;
            // const set = new Set<Base>(store.selectedPokemonWantKeep());
            // if (set.has(pokemon)) {
            //     set.delete(pokemon);
            //     store._listPokemonRepository.removeSlugFromList(store.selectedListEntry(), pokemon.slug);
            // } else {
            //     set.add(pokemon);
            //     store._listPokemonRepository.addSlugToList(store.selectedListEntry(), pokemon.slug);
            // }
            // patchState(store, { selectedPokemonWantKeep: set });

            if (store.selectedListEntry().isLocked) return;
            const next = { ...store.selection() };
            const slug = pokemon.slug;
            if (next[slug] === store.brush()) delete next[slug];
            else next[slug] = store.brush();
            store._listPokemonRepository.setSelection(store.selectedListEntry(), next);
            // patchState(store, { selectedPokemonWantKeep: set });
        },
        selectList(event: Event) {
            const selectElement = event.target as HTMLSelectElement;
            const selectedListSlug = selectElement.value;
            const entry = store.listEntries().find((entry) => entry.slug === selectedListSlug);
            patchState(store, { selectedListEntry: entry });
        },
        changeIsLocked() {
            const newSelectedEntry = store.selectedListEntry();
            newSelectedEntry.isLocked = !newSelectedEntry.isLocked;
            patchState(store, {
                listEntries: store
                    .listEntries()
                    .map((entry) => (entry.slug === newSelectedEntry.slug ? newSelectedEntry : entry)),
                selectedListEntry: newSelectedEntry,
            });
            store._persistListKeys();
        },
        toggleShownForm(kind: keyof ShownForms) {
            const entry = store.selectedListEntry();
            const shownForms = { ...DEFAULT_SHOWN_FORMS, ...entry.shownForms };
            const updated: LabelEntry = { ...entry, shownForms: { ...shownForms, [kind]: !shownForms[kind] } };
            patchState(store, {
                listEntries: store.listEntries().map((e) => (e.slug === updated.slug ? updated : e)),
                selectedListEntry: updated,
            });
            store._persistListKeys();
        },
        addList: (nameList: ListLabel): LabelEntry => {
            const oldListNames = store.listEntries();
            const newId = crypto.randomUUID() as ListSlug;

            const newEntry: LabelEntry = { label: nameList, slug: newId };
            const newList = [...oldListNames, newEntry];
            patchState(store, { listEntries: newList, selectedListEntry: newEntry });
            store._persistListKeys();
            return newEntry;
        },
    })),
    withMethods((store) => ({
        // selectListPokemon(pokemons: Base[]) {
        //     pokemons.forEach((pokemon) => store.selectPokemon(pokemon)); // TODO verify what this is it here
        // },
        reverseSelectedPokemon() {
            if (store.selectedListEntry().isLocked) {
                const message = `Vous ne pouvez pas inverser la selection si la liste est bloqué`;
                store._toastService.prepare('Inversion Impossible', message).showInfo();
                return;
            }

            const message = `Êtes-vous sûr d'inverser la sélection de la liste "${store.selectedListEntry().label}" avec ${store.selectedPokemonWantKeep().size} Pokémon ?`;
            store._toastService.prepare('Confirmation', message).showConfirmation(
                () => {
                    const current = store.selection();
                    const next = Object.fromEntries(
                        store
                            ._allPokemons()
                            .filter((pokemon) => !current[pokemon.slug])
                            .map((pokemon) => [pokemon.slug, store.brush()]),
                    );
                    store._listPokemonRepository.setSelection(store.selectedListEntry(), next);
                },
                () => {},
            );
        },
    })),
    withMethods((store) => ({
        renameSelectedList: (name: string) => {
            const label = name as ListLabel;
            const newSelectedEntry = store.selectedListEntry();
            newSelectedEntry.label = label;
            patchState(store, {
                listEntries: store
                    .listEntries()
                    .map((entry) => (entry.slug === newSelectedEntry.slug ? newSelectedEntry : entry)),
                selectedListEntry: newSelectedEntry,
            });
            store._persistListKeys();
        },
        duplicateSelectedList: (name: string) => {
            // const label = name as ListLabel;
            // const newEntry = store.addList(label);
            // const oldSet: Set<Base> = store.selectedPokemonWantKeep().toList().toSet();
            // store._listPokemonRepository.addAllSlugsToList(
            //     newEntry,
            //     oldSet.toList().map((pokemon) => pokemon.slug),
            // );
            // patchState(store, {
            //     selectedPokemonWantKeep: oldSet,
            // });

            const selection = { ...store.selection() };
            const newEntry = store.addList(name as ListLabel);
            store._listPokemonRepository.setSelection(newEntry, selection);
        },
        deleteSelectedList: () => {
            if (store.listEntries().length === 1) {
                window.alert('Vous ne pouvez pas supprimer la dernière liste');
                return;
            }
            const selectedLabel = store.selectedListEntry().label;
            const message = `Êtes-vous sûr de supprimer la liste "${selectedLabel}" avec ${store.selectedPokemonWantKeep().size} Pokémon ?`;
            store._toastService.prepare('Confirmation', message).showConfirmation(
                () => {
                    // Confirmation
                    store._listPokemonRepository.deleteList(store.selectedListEntry());
                    const oldList = store.listEntries();
                    const newList = oldList.filter((entry) => entry.slug !== store.selectedListEntry().slug);
                    const selectedEntry = newList.first();
                    patchState(store, {
                        listEntries: newList,
                        selectedListEntry: selectedEntry ?? LOCAL_STORAGE_KEEP,
                    });
                    store._persistListKeys();
                    store._toastService.prepare('✓ Supprimée', `Liste "${selectedLabel}" supprimée`).showSuccess();
                },
                () => {
                    // Annulation, ne rien faire
                },
            );
        },
    })),
    withHooks((store) => ({
        async onInit() {
            const injector = inject(Injector);
            effect(() => {
                const forms = store._pokemonRepository.formsByKind();
                const shown = store.shownForms();
                const selection = store.selection();

                const visible = (kind: keyof ShownForms) =>
                    shown[kind] ? forms[kind] : forms[kind].filter((pokemon) => selection[pokemon.slug]);
                const all = [
                    ...store._pokemonRepository.baseForm.getAll(),
                    ...visible('alternative'),
                    ...visible('costume'),
                    ...visible('visual'),
                ];
                patchState(store, { _allPokemons: all.unique() });
            });
            // effect(store._persistListKeys);

            const storageListEntries: LabelEntry[] = await store._listPokemonRepository.getListKeys();

            const selectedSlug = store._localStorageService.get(
                LAST_SELECTED_ENTRY_KEY,
                storageListEntries.first() ?? LOCAL_STORAGE_KEEP,
            );

            patchState(store, {
                // _allPokemons: allPokemons,
                listEntries: storageListEntries,
                selectedListEntry: selectedSlug,
            });
            persistToLocalStorage(LAST_SELECTED_ENTRY_KEY, store.selectedListEntry, injector);
        },
    })),
);
