import { computed, inject } from '@angular/core';
import { allTypes, Base, Dynamax, PokemonSlug, TypePokemon } from '@entities/pokemon';
import { patchState, signalStore, withComputed, withMethods, withProps, withState } from '@ngrx/signals';
import { MoveRepository } from '@repositories/move/move.repository';
import { PokemonDynamaxRepository } from '@repositories/pokemon/pokemon-dynamax';
import { TypeEffectivenessService } from '@services/type-effectiveness-service/type-effectiveness-service';
import { ToastService } from '@shared/features/toast/toast.service';
import { localStorageSignal } from '@shared/utils/utils';

export type ViewMode = 'attack' | 'defense';

export type HalfSecondKind = 'none' | 'type' | 'pokemon';

export type ResultCell = {
    dynamax: Dynamax;
    value: number; // damage (attack) or tankiness (defense)
    type: TypePokemon; // attack type (attack) or received type (defense)
    isStab: boolean;
    isFavorable: boolean;
    isSelected?: boolean;
    isBadComparedToSelected?: boolean;
    halfSecond: HalfSecondKind;
};

const SEARCH_MIN_LENGTH = 3;

// The mode is part of the key so a selection in attack mode doesn't show up in defense mode
const cellKey = (mode: ViewMode, dynamax: Dynamax, type: TypePokemon) =>
    mode === 'attack' ? `attack-${dynamax.pokemon.dexNumber}-${type}` : `defense-${dynamax.pokemon.dexNumber}`;

const mapByType = <T>(fn: (type: TypePokemon) => T): Map<TypePokemon, T> =>
    new Map(allTypes.map((type) => [type, fn(type)] as const));

type State = {
    _selectedKeys: Set<string>;
    search: string;
    selectedType: TypePokemon | null;
};

const initialState: State = {
    _selectedKeys: new Set<string>(),
    search: '',
    selectedType: null,
};

export const DynamaxStore = signalStore(
    { providedIn: 'root' },
    withProps(() => ({
        _storedViewMode: localStorageSignal<ViewMode>('DYNAMAX_VIEW_MODE_KEY', 'attack', (value) =>
            value === 'defense' ? 'defense' : 'attack',
        ),
        _manuallyAddedDynamax: localStorageSignal('MANUALLY_ADDED_DYNAMAX_KEY', [] as Dynamax[], (list) =>
            list
                .filter((raw) => raw.pokemon.quickMoves && raw.pokemon.dynamaxMove.every((move) => move.movementId))
                .map((raw) => new Dynamax(raw.pokemon, raw.isManual)),
        ),
        _typeEffectivenessService: inject(TypeEffectivenessService),
        _toastService: inject(ToastService),
        _pokemonDynamaxRepository: inject(PokemonDynamaxRepository),
        _moveRepository: inject(MoveRepository),
    })),
    withState(initialState),

    // Level 1: raw dynamax list
    withComputed((store) => ({
        viewMode: computed(() => store._storedViewMode()),
        _dynamaxList: computed(() => [
            ...store._pokemonDynamaxRepository.finalDynamax(),
            ...store._manuallyAddedDynamax(),
        ]),
    })),

    // Level 2: the two bases, the only mode-specific parts
    withComputed((store) => ({
        _damageByType: computed(() => {
            const list = store._dynamaxList();
            if (list.length === 0) return new Map<TypePokemon, ResultCell[]>();
            const selectedType = store.selectedType();

            return mapByType((typeOpponent) => {
                const cells: ResultCell[] = [];
                list.forEach((dynamax) => {
                    dynamax.attackType.forEach((typeAttack) => {
                        const typeAffinity = store._typeEffectivenessService.calculEffectivness(
                            typeAttack,
                            typeOpponent,
                            selectedType ?? typeOpponent,
                        );
                        const isStab = dynamax.pokemon.types.includes(typeAttack);
                        const value = dynamax.attack * typeAffinity * dynamax.damageAttack * (isStab ? 1.2 : 1);
                        const halfSecond: HalfSecondKind = dynamax.isHalfSecond(typeAttack)
                            ? 'type'
                            : dynamax.isHalfSecond() && dynamax.hasPokemonBasedMove
                              ? 'pokemon'
                              : 'none';

                        cells.push({
                            dynamax,
                            value,
                            type: typeAttack,
                            isStab,
                            isFavorable: typeAffinity > 1,
                            halfSecond,
                        });
                    });
                });
                return cells.sortDesc('value');
            });
        }),
        _tankinessByType: computed(() => {
            const list = store._dynamaxList();
            if (list.length === 0) return new Map<TypePokemon, ResultCell[]>();

            return mapByType((typeReceived) =>
                list
                    .map((dynamax): ResultCell => {
                        const [first, second] = dynamax.pokemon.types;
                        const typeAffinity = store._typeEffectivenessService.calculEffectivness(
                            typeReceived,
                            first,
                            second ?? first,
                        );
                        return {
                            dynamax,
                            value: (dynamax.defense * dynamax.stamina) / typeAffinity,
                            type: typeReceived,
                            isStab: false,
                            isFavorable: typeAffinity < 1,
                            halfSecond: dynamax.isHalfSecond() ? 'type' : 'none',
                        };
                    })
                    .sortDesc('value'),
            );
        }),
    })),

    // Level 3: base chosen by mode, columns chosen by mode
    withComputed((store) => ({
        _baseByType: computed(() => (store.viewMode() === 'attack' ? store._damageByType() : store._tankinessByType())),
        // In attack mode the selected type comes first; in defense mode the columns are the 18 types
        typeList: computed(() =>
            store.viewMode() === 'attack' ? [store.selectedType(), ...allTypes].compact().unique() : [...allTypes],
        ),
    })),

    // Level 4: selection and max, written once
    withComputed((store) => ({
        _baseWithSelection: computed(() => {
            const base = store._baseByType();
            const keys = store._selectedKeys();
            const mode = store.viewMode();

            return mapByType((type) => {
                let foundInType = false;
                return (base.get(type) ?? []).map((cell): ResultCell => {
                    const isSelected = keys.has(cellKey(mode, cell.dynamax, cell.type));
                    const isBadComparedToSelected = foundInType && !isSelected;
                    if (isSelected) foundInType = true;
                    return { ...cell, isSelected, isBadComparedToSelected };
                });
            });
        }),
        // Lists are sorted in descending order, so the max of a list is its first element
        maxValue: computed(() => {
            let max = 0;
            store._baseByType().forEach((list) => {
                max = Math.max(max, list[0]?.value ?? 0);
            });
            return max;
        }),
    })),

    // Level 5: filter and search
    withComputed((store) => ({
        selectedCells: computed(() => {
            const result: ResultCell[] = [];
            store._baseWithSelection().forEach((list) => {
                list.forEach((cell) => {
                    if (cell.isSelected) result.push(cell);
                });
            });
            return result;
        }),
        _finalResults: computed(() => {
            const isAttack = store.viewMode() === 'attack';
            const breakPointPercent = isAttack && store.selectedType() ? 0.25 : isAttack ? 0.5 : 0.3;
            const breakPoint = store.maxValue() * breakPointPercent;
            const base = store._baseWithSelection();

            return mapByType((type) =>
                (base.get(type) ?? []).filter((cell) => {
                    const doEnoughValue = cell.value >= breakPoint;
                    if (!isAttack) return doEnoughValue || cell.isFavorable;
                    return (doEnoughValue && (cell.isStab || cell.isFavorable)) || (cell.isStab && cell.isFavorable);
                }),
            );
        }),
        _searchResults: computed(() => {
            const search = store.search();
            const base = store._baseWithSelection();
            return mapByType((type) =>
                search.length < SEARCH_MIN_LENGTH
                    ? []
                    : (base.get(type) ?? []).filter((cell) => cell.dynamax.pokemon.name.slugifyIncludes(search)),
            );
        }),
    })),

    // Level 6: what the template iterates over: [search results, final results] per type
    withComputed((store) => ({
        sectionsByType: computed(() => {
            const search = store._searchResults();
            const final = store._finalResults();
            return mapByType((type) => [search.get(type) ?? [], final.get(type) ?? []]);
        }),
    })),

    withMethods((store) => ({
        unselectAll() {
            patchState(store, { _selectedKeys: new Set<string>() });
        },
        selectType(type: TypePokemon) {
            patchState(store, { selectedType: type === store.selectedType() ? null : type });
        },
        setViewMode(viewMode: ViewMode) {
            store._storedViewMode.set(viewMode);
        },
        selectPokemon(selected: ResultCell) {
            const key = cellKey(store.viewMode(), selected.dynamax, selected.type);
            const next = new Set(store._selectedKeys());
            if (next.has(key)) {
                next.delete(key);
            } else {
                next.add(key);
            }
            patchState(store, { _selectedKeys: next });
        },
        setSearch(value: string) {
            patchState(store, { search: value });
        },
        addManualDynamax(base: Base) {
            const alreadyPresent = store._dynamaxList().some((dynamax) => dynamax.pokemon.slug === base.slug);

            if (alreadyPresent) {
                store._toastService
                    .prepare(`${base.name} est déjà dans la liste`, `Un Pokémon déjà présent ne peut pas être rajouté.`)
                    .showWarning();
                return;
            }

            const moves = store._moveRepository.fastMove.getMany(base.quickMoves.concat(base.eliteQuickMove)).compact();
            const quickMoveTypes = moves.map((move) => move.pokemonType);

            if (quickMoveTypes.length === 0) {
                store._toastService
                    .prepare(`Aucune attaque trouvée pour ${base.name}`, `Contacter un admin pour reporter ce bug.`)
                    .showWarning();
                return;
            }

            const dynamax = Dynamax.fromBase(base, moves);
            store._manuallyAddedDynamax.update((previous) => [...previous, dynamax]);
        },
        removeManualDynamax(slug: PokemonSlug) {
            store._manuallyAddedDynamax.update((previous) => previous.filter((d) => d.pokemon.slug !== slug));
        },
    })),
);
