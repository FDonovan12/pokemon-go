import { computed, inject, Injectable, linkedSignal, resource } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { LabelEntry } from '@entities/label';
import { Base, oldSlugToNew, PokemonSlug } from '@entities/pokemon';
import { ListColor } from '@repositories/filters-repository';
import { PokemonRepository } from '@repositories/pokemon/pokemon.repository';
import { LocalStorageService } from '@services/local-storage-service/local-storage-service';
import { SupabaseService } from '@services/supabase-service/supabase.service';
import { ToastService } from '@shared/features/toast/toast.service';
import { filter, firstValueFrom } from 'rxjs';
import { InternalListPokemonRepository } from './internal-list-pokemon.repository';

const LOCAL_STORAGE_KEEP = { label: 'veut garder', slug: 'pokemon-want-keep' } as LabelEntry;
export const LOCAL_STORAGE_KEEP_KEYS = 'pokemon-want-keep-keys';
const PAGE_SIZE = 1000; // limite par défaut de Supabase par requête

// type ListsState = { keys: LabelEntry[]; slugsByList: Record<string, PokemonSlug[]> };
export type ListSelection = Partial<Record<PokemonSlug, ListColor>>;
type ListsState = { keys: LabelEntry[]; selectionByList: Record<string, ListSelection> };
type ListRef = LabelEntry | { slug: string };

@Injectable({ providedIn: 'root' })
export class ListPokemonRepository {
    private readonly _localStorageService = inject(LocalStorageService);
    private readonly _pokemonRepository = inject(PokemonRepository);
    private readonly _internalListPokemonRepository = inject(InternalListPokemonRepository);
    private readonly _supabaseService = inject(SupabaseService);
    private readonly _toastService = inject(ToastService);

    // ---------- Chargement unique ----------

    private readonly _source = resource({
        params: () => (this._supabaseService.sessionReady() ? { userId: this._supabaseService.userId() } : undefined),
        loader: ({ params }) => (params.userId ? this.loadRemote(params.userId) : Promise.resolve(this.loadLocal())),
    });

    // État en mémoire : les écritures le modifient directement (optimiste)
    private readonly _state = linkedSignal<ListsState | undefined>(() =>
        this._source.hasValue() ? this._source.value() : undefined,
    );

    readonly ready = computed(() => this._state() !== undefined);
    private readonly _ready$ = toObservable(this.ready);

    whenReady(): Promise<void> {
        if (this.ready()) return Promise.resolve();
        return firstValueFrom(this._ready$.pipe(filter(Boolean))).then(() => undefined);
    }

    private loadLocal(): ListsState {
        const stored = this._localStorageService.get<LabelEntry[]>(LOCAL_STORAGE_KEEP_KEYS, []);
        const keys = stored.length === 0 ? [LOCAL_STORAGE_KEEP] : stored;
        const selectionByList: Record<string, ListSelection> = {};
        keys.forEach((key) => (selectionByList[key.slug] = this.readLocal(key.slug)));
        return { keys, selectionByList };
    }

    private readLocal(listSlug: string): ListSelection {
        const stored = this._localStorageService.get<string[] | Record<string, ListColor>>(listSlug, {});
        const entries: [string, ListColor][] = Array.isArray(stored)
            ? stored.map((slug) => [slug, 'green'])
            : Object.entries(stored);

        const selection: ListSelection = {};
        for (const [raw, color] of entries) {
            const slug = oldSlugToNew(raw as any) as PokemonSlug;
            if (slug === raw || !selection[slug]) selection[slug] = color; // le nouveau slug gagne
        }
        return selection;
    }

    private async loadRemote(userId: string): Promise<ListsState> {
        const client = this._supabaseService.client;
        const { data } = await client.from('user_data').select('list_keys').single();
        const keys = (data?.list_keys as LabelEntry[]) ?? [];

        const selectionByList: Record<string, ListSelection> = {};
        const legacyRows: { listSlug: string; raw: string; slug: PokemonSlug; color: ListColor }[] = [];

        for (let from = 0; ; from += PAGE_SIZE) {
            const { data: rows, error } = await client
                .from('list_pokemons')
                .select('list_slug, slug_pokemon, color')
                .eq('user_id', userId)
                .order('list_slug')
                .order('slug_pokemon')
                .range(from, from + PAGE_SIZE - 1);
            if (error) throw error;
            for (const row of rows ?? []) {
                const slug = oldSlugToNew(row.slug_pokemon) as PokemonSlug;
                const color = row.color as ListColor;
                const selection = (selectionByList[row.list_slug] ??= {});
                if (slug === row.slug_pokemon || !selection[slug]) selection[slug] = color;
                if (slug !== row.slug_pokemon) {
                    legacyRows.push({ listSlug: row.list_slug, raw: row.slug_pokemon, slug, color });
                }
            }
            if ((rows?.length ?? 0) < PAGE_SIZE) break;
        }
        if (legacyRows.length > 0) void this.migrateLegacyRows(userId, legacyRows);
        return { keys: keys.length === 0 ? [LOCAL_STORAGE_KEEP] : keys, selectionByList };
    }

    // ---------- Lecture synchrone (réactive) ----------

    readonly listKeys = computed(() => this._state()?.keys ?? []);

    getSelectionSync(entry: ListRef): ListSelection {
        return this._state()?.selectionByList[entry.slug] ?? {};
    }

    getSlugsSync(entry: ListRef): PokemonSlug[] {
        return Object.keys(this.getSelectionSync(entry)) as PokemonSlug[]; // TODO Usefull ?
    }

    // getPokemonsForListSync(entry: ListRef): Base[] {
    //     const internal = this._internalListPokemonRepository.getPokemonsForInternalList(entry);
    //     if (internal) return internal as Base[];
    //     return this._pokemonRepository.differentForm.getMany(this.getSlugsSync(entry));
    // }
    getPokemonsForListSync(entry: ListRef, color: ListColor): Base[] {
        const internal = this._internalListPokemonRepository.getPokemonsForInternalList(entry);
        if (internal) return internal as Base[];
        const selection = this.getSelectionSync(entry);
        const slugs = this.getSlugsSync(entry).filter((slug) => color === 'both' || selection[slug] === color);
        return this._pokemonRepository.allForm.getMany(slugs);
    }

    listExistsSync(slug: string): boolean {
        if (this._internalListPokemonRepository.getPokemonsForInternalList({ slug })) return true;
        return this.listKeys().some((key) => key.slug === slug);
    }

    // ---------- Anciennes méthodes (signatures inchangées) ----------

    async getListKeys(): Promise<LabelEntry[]> {
        await this.whenReady();
        return this.listKeys();
    }

    async getSlugsForList(entry: ListRef): Promise<PokemonSlug[]> {
        await this.whenReady();
        return this.getSlugsSync(entry);
    }

    async getPokemonsForList(entry: ListRef): Promise<Base[]> {
        await this.whenReady();
        return this.getPokemonsForListSync(entry, 'both');
    }

    async listExists(entry: { slug: string }): Promise<boolean> {
        await this.whenReady();
        return this.listExistsSync(entry.slug);
    }

    // ---------- Écritures optimistes ----------

    // private patchSlugs(listSlug: string, slugs: PokemonSlug[]): void {
    //     this._state.update((s) => s && { ...s, slugsByList: { ...s.slugsByList, [listSlug]: slugs } });
    // }

    // /** Remplace tout le contenu d'une liste en une seule écriture (à préférer pour les sélections en masse). */
    // async setSlugs(entry: ListRef, slugs: PokemonSlug[]): Promise<void> {
    //     await this.whenReady();
    //     const next = [...new Set(slugs)];
    //     const previous = new Set(this.getSlugsSync(entry));
    //     const nextSet = new Set(next);
    //     const added = next.filter((slug) => !previous.has(slug));
    //     const removed = [...previous].filter((slug) => !nextSet.has(slug));
    //     if (added.length === 0 && removed.length === 0) return;
    //     this.patchSlugs(entry.slug, next);
    //     await this.persistSlugs(entry.slug, added, removed);
    // }

    // async addAllSlugsToList(entry: ListRef, slugs: PokemonSlug[]): Promise<void> {
    //     await this.whenReady();
    //     await this.setSlugs(entry, [...this.getSlugsSync(entry), ...slugs]);
    // }

    // private async persistSlugs(listSlug: string, added: PokemonSlug[], removed: PokemonSlug[]): Promise<void> {
    //     const userId = this._supabaseService.userId();
    //     try {
    //         if (userId) {
    //             const client = this._supabaseService.client;
    //             if (added.length > 0) {
    //                 // le trio unique en base évite les doublons, comme avant
    //                 await client
    //                     .from('list_pokemons')
    //                     .upsert(added.map((slug) => ({ user_id: userId, list_slug: listSlug, slug_pokemon: slug })));
    //             }
    //             if (removed.length > 0) {
    //                 await client
    //                     .from('list_pokemons')
    //                     .delete()
    //                     .eq('user_id', userId)
    //                     .eq('list_slug', listSlug)
    //                     .in('slug_pokemon', removed);
    //             }
    //         } else {
    //             this._localStorageService.set(listSlug, this.getSlugsSync({ slug: listSlug }));
    //         }
    //     } catch (error) {
    //         this.notifyError(error);
    //     }
    // }

    async setSelection(entry: ListRef, next: ListSelection): Promise<void> {
        await this.whenReady();
        const previous = this.getSelectionSync(entry);
        const changed = (Object.keys(next) as PokemonSlug[]).filter((slug) => next[slug] !== previous[slug]);
        const removed = (Object.keys(previous) as PokemonSlug[]).filter((slug) => !next[slug]);
        if (changed.length === 0 && removed.length === 0) return;

        this._state.update((s) => s && { ...s, selectionByList: { ...s.selectionByList, [entry.slug]: next } });
        await this.persistSelection(entry.slug, next, changed, removed);
    }

    async setSlugs(entry: ListRef, slugs: PokemonSlug[]): Promise<void> {
        await this.whenReady();
        const previous = this.getSelectionSync(entry);
        await this.setSelection(entry, Object.fromEntries(slugs.map((s) => [s, previous[s] ?? 'green'])));
    }

    async addAllSlugsToList(entry: ListRef, slugs: PokemonSlug[], color: ListColor = 'green'): Promise<void> {
        await this.whenReady();
        const added = Object.fromEntries(slugs.map((s) => [s, color]));
        await this.setSelection(entry, { ...this.getSelectionSync(entry), ...added });
    }

    private async persistSelection(
        listSlug: string,
        selection: ListSelection,
        changed: PokemonSlug[],
        removed: PokemonSlug[],
    ): Promise<void> {
        const userId = this._supabaseService.userId();
        try {
            if (!userId) {
                this._localStorageService.set(listSlug, selection);
                return;
            }
            const client = this._supabaseService.client;
            if (changed.length > 0) {
                const { error } = await client.from('list_pokemons').upsert(
                    changed.map((slug) => ({
                        user_id: userId,
                        list_slug: listSlug,
                        slug_pokemon: slug,
                        color: selection[slug],
                    })),
                    { onConflict: 'user_id,list_slug,slug_pokemon' },
                );
                if (error) throw error;
            }
            if (removed.length > 0) {
                const { error } = await client
                    .from('list_pokemons')
                    .delete()
                    .eq('user_id', userId)
                    .eq('list_slug', listSlug)
                    .in('slug_pokemon', removed);
                if (error) throw error;
            }
        } catch (error) {
            this.notifyError(error);
        }
    }

    async addSlugToList(entry: ListRef, slug: PokemonSlug): Promise<void> {
        await this.addAllSlugsToList(entry, [slug]);
    }

    async removeSlugFromList(entry: ListRef, slug: PokemonSlug): Promise<void> {
        await this.whenReady();
        await this.setSlugs(
            entry,
            this.getSlugsSync(entry).filter((s) => s !== slug),
        );
    }

    async saveListKeys(entries: LabelEntry[]): Promise<void> {
        await this.whenReady();
        this._state.update((s) => s && { ...s, keys: entries });
        const userId = this._supabaseService.userId();
        try {
            if (userId) {
                await this._supabaseService.client
                    .from('user_data')
                    .upsert({ user_id: userId, list_keys: entries }, { onConflict: 'user_id' });
            } else {
                this._localStorageService.set(LOCAL_STORAGE_KEEP_KEYS, entries);
            }
        } catch (error) {
            this.notifyError(error);
        }
    }

    async deleteList(entry: ListRef): Promise<void> {
        await this.whenReady();
        const keys = this.listKeys().filter((key) => key.slug !== entry.slug);
        this._state.update((s) => {
            if (!s) return s;
            const { [entry.slug]: _removed, ...selectionByList } = s.selectionByList;
            return { keys, selectionByList };
        });
        const userId = this._supabaseService.userId();
        try {
            if (userId) {
                await this._supabaseService.client
                    .from('list_pokemons')
                    .delete()
                    .eq('user_id', userId)
                    .eq('list_slug', entry.slug);
            } else {
                this._localStorageService.remove(entry.slug);
            }
        } catch (error) {
            this.notifyError(error);
        }
        await this.saveListKeys(keys);
    }

    private notifyError(error: unknown): void {
        console.error(error);
        this._toastService
            .prepare('❌ Erreur', 'La sauvegarde a échoué, la modification peut être perdue au prochain chargement.')
            .showError();
    }

    private async migrateLegacyRows(
        userId: string,
        legacyRows: { listSlug: string; raw: string; slug: PokemonSlug; color: ListColor }[],
    ): Promise<void> {
        const client = this._supabaseService.client;
        try {
            // 1. Les lignes au nouveau format (doublons ignorés par le trio unique)
            const newRows = legacyRows.map((row) => ({
                user_id: userId,
                list_slug: row.listSlug,
                slug_pokemon: row.slug,
                color: row.color,
            }));
            const { error: upsertError } = await client.from('list_pokemons').upsert(newRows);
            if (upsertError) throw upsertError;

            // 2. Puis suppression des anciennes, liste par liste, par paquets (limite de taille d'URL)
            const rawByList = legacyRows.groupBy((row) => row.listSlug);
            for (const [listSlug, rows] of rawByList.toList()) {
                const raws = (rows ?? []).map((row) => row.raw);
                for (let i = 0; i < raws.length; i += 100) {
                    const { error } = await client
                        .from('list_pokemons')
                        .delete()
                        .eq('user_id', userId)
                        .eq('list_slug', listSlug)
                        .in('slug_pokemon', raws.slice(i, i + 100));
                    if (error) throw error;
                }
            }
        } catch (error) {
            console.error('Migration des anciens slugs échouée', error);
        }
    }
}
