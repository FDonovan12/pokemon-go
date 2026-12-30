import { computed, debounced, inject } from '@angular/core';
import { PokemonData } from '@entities/pokemon';
import { patchState, signalStoreFeature, withComputed, withMethods, withProps, withState } from '@ngrx/signals';
import { InternalListPokemonRepository } from '@repositories/list-pokemon-repository/internal-list-pokemon.repository';

export type CustomSearchResolver<T extends PokemonData> = (search: string, allPokemons: T[]) => T[] | undefined;
type MaybeCustomSearch<T extends PokemonData> = { _customSearch?: CustomSearchResolver<T> };

const createInitialState = <T extends PokemonData>() => ({
    _allPokemons: [] as T[],
    search: '',
});

export function withPokemonTextSearch<T extends PokemonData>() {
    return signalStoreFeature(
        withProps(() => ({
            _internalListPokemonRepository: inject(InternalListPokemonRepository),
        })),
        withState(createInitialState<T>()),
        withProps((store) => ({
            _debouncedSearch: debounced(store.search, 300),
        })),
        withComputed((store) => {
            const searchTerm = (term: string, allPokemons: T[]): T[] => {
                const customSearchFn = (store as unknown as MaybeCustomSearch<T>)._customSearch;
                const custom = customSearchFn?.(term, allPokemons);
                if (custom) return custom;

                const internal = store._internalListPokemonRepository.getPokemonsForInternalListBySearch(term);
                if (internal) return internal as T[];

                const isDexNumber = /^\d+$/.test(term);

                const families = allPokemons
                    .filter((p) =>
                        isDexNumber
                            ? p.dexNumber === Number(term)
                            : p.slug.slugifyIncludes(term) || p.types.some((type) => type.slugifyEquals(term)),
                    )
                    .map((p) => p.family)
                    .toSet();

                return allPokemons
                    .filter((p) => families.has(p.family))
                    .groupBy('family')
                    .toList('values')
                    .flat();
            };
            const matchTerm = (term: string, allPokemons: T[]): T[] => {
                if (!term.startsWith('!')) return searchTerm(term, allPokemons);

                const excluded = searchTerm(term.slice(1).trim(), allPokemons)
                    .map((p) => p.slug)
                    .toSet();
                return allPokemons.filter((p) => !excluded.has(p.slug));
            };
            return {
                searchResults: computed((): T[] => {
                    const search = store._debouncedSearch.value() ?? '';
                    const allPokemons = store._allPokemons() ?? ([] as T[]);

                    // "a, b & c" => [['a', 'b'], ['c']]
                    const groups = search
                        .split('&')
                        .map((group) =>
                            group
                                .split(',')
                                .map((term) => term.trim())
                                .filter((term) => term !== '' && term !== '!'),
                        )
                        .filter((group) => group.length > 0);

                    if (groups.length === 0) return allPokemons;
                    if (groups.length === 1 && groups[0].length === 1) return matchTerm(groups[0][0], allPokemons);

                    const [first, ...others] = groups.map(
                        (terms) =>
                            new Map(terms.flatMap((term) => matchTerm(term, allPokemons)).map((p) => [p.slug, p])),
                    );

                    return sortByFamily([...first.values()].filter((p) => others.every((group) => group.has(p.slug))));
                }),
            };
        }),
        withMethods((store) => ({
            setSearch: (value: string) => patchState(store, { search: value }),
            clearSearch: () => patchState(store, { search: '' }),
        })),
    );
}

export const sortByFamily = <T extends PokemonData>(pokemons: T[]): T[] =>
    pokemons
        .groupBy('family')
        .toList('values')
        .map((family) => family.sortAsc('dexNumber'))
        .flat();
