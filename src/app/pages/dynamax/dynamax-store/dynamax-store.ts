import { computed, inject } from '@angular/core';
import { allTypes, Base, Dynamax, PokemonSlug, TypePokemon } from '@entities/pokemon';
import { patchState, signalStore, withComputed, withMethods, withProps, withState } from '@ngrx/signals';
import { MoveRepository } from '@repositories/move/move.repository';
import { PokemonDynamaxRepository } from '@repositories/pokemon/pokemon-dynamax';
import { PokemonRepository } from '@repositories/pokemon/pokemon.repository';
import { TypeEffectivenessService } from '@services/type-effectiveness-service/type-effectiveness-service';
import { ToastService } from '@shared/features/toast/toast.service';
import { localStorageSignal } from '@shared/utils/utils';

export type ViewMode = 'attack' | 'defense' | 'boss';
export type TableKind = 'attack' | 'defense';
export type TableId = 'attack' | 'defense' | 'bossAttack' | 'bossDefense';
export type HalfSecondKind = 'none' | 'type' | 'pokemon';

export type ResultCell = {
    dynamax: Dynamax;
    value: number; // damage (attack) or tankiness (defense)
    type: TypePokemon; // attack type (attack) or received type (defense)
    isStab: boolean;
    isFavorable: boolean; // super effective (attack) or resisted (defense)
    halfSecond: HalfSecondKind;
    isSelected?: boolean;
    isBadComparedToSelected?: boolean;
};

export type Column = {
    key: TypePokemon; // opponent type (attack) or received type (defense)
    secondType: TypePokemon; // second type of the defender, only used by the attack calculation
    labelTypes: TypePokemon[]; // types shown in the column header
};

export type TableView = {
    id: TableId;
    kind: TableKind;
    title: string;
    keyPrefix: string;
    columns: Column[];
    sections: Map<TypePokemon, ResultCell[][]>; // [search results, final results] per column
    maxValue: number;
};

const SEARCH_MIN_LENGTH = 3;
const STAB_MULTIPLIER = 1.2;

// The prefix carries the table (and the boss), so selections never leak from one table to another
const cellKey = (prefix: string, kind: TableKind, dynamax: Dynamax, type: TypePokemon) =>
    kind === 'attack' ? `${prefix}-${dynamax.pokemon.slug}-${type}` : `${prefix}-${dynamax.pokemon.slug}`;

const mapByColumn = <T>(columns: Column[], fn: (column: Column) => T): Map<TypePokemon, T> =>
    new Map(columns.map((column) => [column.key, fn(column)] as const));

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
    withProps(() => {
        const viewMode = localStorageSignal<ViewMode>('DYNAMAX_VIEW_MODE_KEY', 'attack', (value) =>
            value === 'defense' || value === 'boss' ? value : 'attack',
        );
        const bossSlug = localStorageSignal<PokemonSlug | null>('DYNAMAX_BOSS_SLUG_KEY', null);

        return {
            _viewMode: viewMode,
            viewMode: viewMode.asReadonly(),
            _bossSlug: bossSlug,
            bossSlug: bossSlug.asReadonly(),
            _manuallyAddedSlugs: localStorageSignal('MANUALLY_ADDED_DYNAMAX_KEY', [] as PokemonSlug[], (list) =>
                // migre les anciennes entrées (objets complets) vers des slugs
                (list as unknown as Array<PokemonSlug | { pokemon: { slug: PokemonSlug } }>).map((raw) =>
                    typeof raw === 'string' ? raw : raw.pokemon.slug,
                ),
            ),
            _typeEffectivenessService: inject(TypeEffectivenessService),
            _toastService: inject(ToastService),
            _pokemonDynamaxRepository: inject(PokemonDynamaxRepository),
            _pokemonRepository: inject(PokemonRepository),
            _moveRepository: inject(MoveRepository),
        };
    }),
    withState(initialState),

    // Level 1: dynamax list and boss
    withComputed((store) => ({
        _dynamaxList: computed(() => {
            const manuallyAddedDynamax = computed(() =>
                store._pokemonRepository.allForm
                    .getMany(store._manuallyAddedSlugs())
                    .compact()
                    .map((base) => {
                        const moves = store._moveRepository.fastMove
                            .getMany(base.quickMoves.concat(base.eliteQuickMove))
                            .compact();

                        return moves.length > 0 ? Dynamax.fromBase(base, moves) : undefined;
                    })
                    .compact(),
            );

            return [...store._pokemonDynamaxRepository.finalDynamax(), ...manuallyAddedDynamax()];
        }),
        boss: computed((): Base | undefined => {
            const slug = store.bossSlug();
            return slug ? store._pokemonRepository.differentForm.get(slug) : undefined;
        }),
    })),

    // Level 2: types of the boss' charged moves (one per distinct type)
    withComputed((store) => ({
        _bossMoveTypes: computed((): TypePokemon[] => {
            const boss = store.boss();
            if (!boss) return [];
            return store._moveRepository.cinematicMove
                .getMany(boss.cinematicMoves.concat(boss.eliteCinematicMove))
                .compact()
                .map((move) => move.pokemonType)
                .unique();
        }),
    })),

    // Level 3: columns of each kind of table, depending on the mode
    withComputed((store) => ({
        _attackColumns: computed((): Column[] => {
            if (store.viewMode() === 'boss') {
                const boss = store.boss();
                if (!boss) return [];
                const [first, second] = boss.types;
                return [{ key: first, secondType: second ?? first, labelTypes: boss.types }];
            }
            const selectedType = store.selectedType();
            return [selectedType, ...allTypes]
                .compact()
                .unique()
                .map((type) => ({
                    key: type,
                    secondType: selectedType ?? type,
                    labelTypes: [selectedType, type].compact().unique(),
                }));
        }),
        _defenseColumns: computed((): Column[] => {
            const types: readonly TypePokemon[] = store.viewMode() === 'boss' ? store._bossMoveTypes() : allTypes;
            return types.map((type) => ({ key: type, secondType: type, labelTypes: [type] }));
        }),
    })),

    // Level 4: the two bases, the only calculation-specific parts
    withComputed((store) => ({
        _damageBase: computed(() => {
            const list = store._dynamaxList();

            return mapByColumn(store._attackColumns(), (column) => {
                const cells: ResultCell[] = [];
                list.forEach((dynamax) => {
                    dynamax.attackType.forEach((typeAttack) => {
                        const typeAffinity = store._typeEffectivenessService.calculEffectivness(
                            typeAttack,
                            column.key,
                            column.secondType,
                        );
                        const isStab = dynamax.pokemon.types.includes(typeAttack);
                        const value =
                            dynamax.attack * typeAffinity * dynamax.damageAttack * (isStab ? STAB_MULTIPLIER : 1);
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
        _tankinessBase: computed(() => {
            const list = store._dynamaxList();

            return mapByColumn(store._defenseColumns(), (column) =>
                list
                    .map((dynamax): ResultCell => {
                        const [first, second] = dynamax.pokemon.types;
                        const typeAffinity = store._typeEffectivenessService.calculEffectivness(
                            column.key,
                            first,
                            second ?? first,
                        );
                        return {
                            dynamax,
                            value: (dynamax.defense * dynamax.stamina) / typeAffinity,
                            type: column.key,
                            isStab: false,
                            isFavorable: typeAffinity < 1,
                            halfSecond: dynamax.isHalfSecond() ? 'type' : 'none',
                        };
                    })
                    .sortDesc('value'),
            );
        }),
    })),

    // Level 5: selection, max, filter and search written once, instantiated for each kind
    withComputed((store) => {
        const createTable = (kind: TableKind) => {
            const isAttack = kind === 'attack';
            const base = isAttack ? store._damageBase : store._tankinessBase;
            const columns = isAttack ? store._attackColumns : store._defenseColumns;

            const id = computed(
                (): TableId => (store.viewMode() === 'boss' ? (isAttack ? 'bossAttack' : 'bossDefense') : kind),
            );
            const keyPrefix = computed(() => (store.viewMode() === 'boss' ? `boss-${store.bossSlug()}-${kind}` : kind));

            const withSelection = computed(() => {
                const baseMap = base();
                const keys = store._selectedKeys();
                const prefix = keyPrefix();

                return mapByColumn(columns(), (column) => {
                    let foundInColumn = false;
                    return (baseMap.get(column.key) ?? []).map((cell): ResultCell => {
                        const isSelected = keys.has(cellKey(prefix, kind, cell.dynamax, cell.type));
                        const isBadComparedToSelected = foundInColumn && !isSelected;
                        if (isSelected) foundInColumn = true;
                        return { ...cell, isSelected, isBadComparedToSelected };
                    });
                });
            });

            // Lists are sorted in descending order, so the max of a list is its first element
            const maxValue = computed(() => {
                let max = 0;
                base().forEach((list) => {
                    max = Math.max(max, list[0]?.value ?? 0);
                });
                return max;
            });

            const finalResults = computed(() => {
                const breakPointPercent = isAttack
                    ? store.viewMode() === 'attack' && store.selectedType()
                        ? 0.25
                        : 0.5
                    : 0.3;
                const breakPoint = maxValue() * breakPointPercent;
                const selection = withSelection();

                return mapByColumn(columns(), (column) =>
                    (selection.get(column.key) ?? []).filter((cell) => {
                        const doEnoughValue = cell.value >= breakPoint;
                        if (!isAttack) return doEnoughValue || cell.isFavorable;
                        return (
                            (doEnoughValue && (cell.isStab || cell.isFavorable)) || (cell.isStab && cell.isFavorable)
                        );
                    }),
                );
            });

            const searchResults = computed(() => {
                const search = store.search();
                const selection = withSelection();
                return mapByColumn(columns(), (column) =>
                    search.length < SEARCH_MIN_LENGTH
                        ? []
                        : (selection.get(column.key) ?? []).filter((cell) =>
                              cell.dynamax.pokemon.name.slugifyIncludes(search),
                          ),
                );
            });

            const sections = computed(() => {
                const search = searchResults();
                const final = finalResults();
                return mapByColumn(columns(), (column) => [search.get(column.key) ?? [], final.get(column.key) ?? []]);
            });

            const selectedCells = computed(() => {
                const result: ResultCell[] = [];
                withSelection().forEach((list) =>
                    list.forEach((cell) => {
                        if (cell.isSelected) result.push(cell);
                    }),
                );
                return result;
            });

            return { id, keyPrefix, columns, sections, maxValue, selectedCells };
        };

        const attackTable = createTable('attack');
        const defenseTable = createTable('defense');

        return {
            // What the template iterates over: one table (attack, defense) or two (boss)
            tables: computed((): TableView[] => {
                const mode = store.viewMode();
                const boss = store.boss();
                if (mode === 'boss' && !boss) return [];

                const kinds: TableKind[] =
                    mode === 'attack' ? ['attack'] : mode === 'defense' ? ['defense'] : ['attack', 'defense'];

                return kinds.map((kind) => {
                    const table = kind === 'attack' ? attackTable : defenseTable;
                    const title =
                        mode !== 'boss' || !boss
                            ? ''
                            : kind === 'attack'
                              ? `Offensif contre ${boss.name}`
                              : `Défensif face aux attaques de ${boss.name}`;
                    return {
                        id: table.id(),
                        kind,
                        title,
                        keyPrefix: table.keyPrefix(),
                        columns: table.columns(),
                        sections: table.sections(),
                        maxValue: table.maxValue(),
                    };
                });
            }),
            selectedCells: computed(() => {
                const mode = store.viewMode();
                if (mode === 'attack') return attackTable.selectedCells();
                if (mode === 'defense') return defenseTable.selectedCells();
                return [...attackTable.selectedCells(), ...defenseTable.selectedCells()];
            }),
        };
    }),

    withMethods((store) => ({
        unselectAll() {
            patchState(store, { _selectedKeys: new Set<string>() });
        },
        selectType(type: TypePokemon) {
            patchState(store, { selectedType: type });
        },
        setViewMode(viewMode: ViewMode) {
            store._viewMode.set(viewMode);
        },
        selectBoss(base: Base) {
            store._bossSlug.set(base.slug);
        },
        clearBoss() {
            store._bossSlug.set(null);
        },
        selectPokemon(table: TableView, cell: ResultCell) {
            const key = cellKey(table.keyPrefix, table.kind, cell.dynamax, cell.type);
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

            if (moves.length === 0) {
                store._toastService
                    .prepare(`Aucune attaque trouvée pour ${base.name}`, `Contacter un admin pour reporter ce bug.`)
                    .showWarning();
                return;
            }

            store._manuallyAddedSlugs.update((previous) => [...previous, base.slug]);
        },
        removeManualDynamax(slug: PokemonSlug) {
            store._manuallyAddedSlugs.update((previous) => previous.filter((pokemonSLug) => pokemonSLug !== slug));
        },
    })),
);
