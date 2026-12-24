import { computed, inject, Injectable, Signal } from '@angular/core';
import { PokemonSlug } from '@entities/pokemon';
import { ListColor } from '@repositories/filters-repository';
import { ListSelection } from '@repositories/list-pokemon-repository/list-pokemon.repository';
import { PokemonRepository } from '@repositories/pokemon/pokemon.repository';
import * as LZ from 'lz-string';

export interface ShareData {
    selection: ListSelection;
}

@Injectable({
    providedIn: 'root',
})
export class ShareListService {
    private readonly _pokemonRepository: PokemonRepository = inject(PokemonRepository);

    SLUG_DICTIONARY: Signal<PokemonSlug[]> = computed(() =>
        this._pokemonRepository.differentForm.getAll().map((pokemon) => pokemon.slug),
    );
    SLUG_INDEX: Signal<Map<PokemonSlug, number>> = computed(
        () => new Map(this.SLUG_DICTIONARY().map((slug, index) => [slug, index])),
    );

    generateShareUrl(selection: ListSelection): string {
        const slugs = Object.keys(selection) as PokemonSlug[];
        const encode = (color: ListColor) => {
            const indexes = this.slugsToIndexes(slugs.filter((slug) => selection[slug] === color));
            return indexes.length ? this.encodeIds(indexes) : '';
        };
        const compressed = LZ.compressToEncodedURIComponent(`${encode('green')}|${encode('orange')}`);
        return `${window.location.origin}/pokemon-go/keep/share/${compressed}`;
    }

    private slugsToIndexes(slugs: PokemonSlug[]): number[] {
        return slugs.map((slug) => {
            const index = this.SLUG_INDEX().get(slug);
            if (index === undefined) {
                throw new Error(`Slug inconnu dans le dictionnaire: "${slug}"`);
            }
            return index;
        });
    }

    private indexesToSlugs(indexes: number[]): PokemonSlug[] {
        return indexes.map((index) => {
            const slug = this.SLUG_DICTIONARY()[index];
            if (slug === undefined) {
                throw new Error(`Index hors dictionnaire: ${index}`);
            }
            return slug;
        });
    }

    private compressShareData(ids: number[]): string {
        const encoded = this.encodeIds(ids);
        const compress = LZ.compressToEncodedURIComponent(encoded);
        return compress;
    }

    decompressShareData(compressed: string): ShareData | null {
        try {
            const decompressed = LZ.decompressFromEncodedURIComponent(compressed);
            if (!decompressed) return null;
            const [green = '', orange = ''] = decompressed.split('|');
            const entries = (encoded: string, color: ListColor) =>
                encoded ? this.indexesToSlugs(this.decodeIds(encoded)).map((slug) => [slug, color]) : [];
            return { selection: Object.fromEntries([...entries(green, 'green'), ...entries(orange, 'orange')]) };
        } catch {
            return null;
        }
    }

    private encodeIds(ids: number[]): string {
        const sorted = [...ids].sort((a, b) => a - b);
        const ranges: string[] = [];
        let start = sorted[0];
        let end = sorted[0];

        for (let i = 1; i < sorted.length; i++) {
            if (sorted[i] === end + 1) {
                end = sorted[i];
            } else {
                ranges.push(start === end ? `${start}` : `${start}-${end}`);
                start = end = sorted[i];
            }
        }
        ranges.push(start === end ? `${start}` : `${start}-${end}`);

        return ranges.join(',');
    }

    private decodeIds(encoded: string): number[] {
        return encoded.split(',').flatMap((part) => {
            const [start, end] = part.split('-').map(Number);
            if (end === undefined) return [start];
            return Array.from({ length: end - start + 1 }, (_, i) => start + i);
        });
    }
}
