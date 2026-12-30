import { computed } from '@angular/core';
import { generationsPokemon, PokemonData } from '@entities/pokemon';
import { patchState, signalStoreFeature, withComputed, withMethods, withState } from '@ngrx/signals';
import { sortByFamily, withPokemonTextSearch } from './with-pokemon-text-search.feature';

const MAX_GENERATION = Math.max(...generationsPokemon);
const MIN_GENERATION = Math.min(...generationsPokemon);

export function withPokemonSearch<T extends PokemonData>() {
    return signalStoreFeature(
        withPokemonTextSearch<T>(),
        withState({ generationSelected: 1 }),
        withComputed((store) => ({
            resultSelected: computed((): T[] => {
                const search = store._debouncedSearch.value();
                if (search && search.trim() !== '') return sortByFamily(store.searchResults());

                const allPokemons = store._allPokemons() ?? ([] as T[]);
                const isInSelectedGeneration = (pokemon: T) => pokemon.generation === store.generationSelected();

                const inGeneration = allPokemons.filter(isInSelectedGeneration);
                const families = inGeneration.toSet('family');
                const relatives = allPokemons.filter(
                    (pokemon) => !isInSelectedGeneration(pokemon) && families.has(pokemon.family),
                );

                return sortByFamily([...inGeneration, ...relatives]);
            }),
        })),
        withMethods((store) => ({
            decrementGeneration: () =>
                patchState(store, { generationSelected: Math.max(store.generationSelected() - 1, MIN_GENERATION) }),
            incrementGeneration: () =>
                patchState(store, { generationSelected: Math.min(store.generationSelected() + 1, MAX_GENERATION) }),
            selectGeneration: (generation: number) => patchState(store, { generationSelected: generation }),
        })),
    );
}
