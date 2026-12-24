import { ChangeDetectionStrategy, Component, computed, inject, signal, Signal } from '@angular/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { form, FormField, required } from '@angular/forms/signals';
import { ListLabel } from '@entities/label';
import { generationsPokemon } from '@entities/pokemon';
import { ClipboardService } from '@services/clipboard-service/clipboard-service';
import { FilterService } from '@services/filter-service/filter-service';
import { ShareListService } from '@services/share-list/share-list.service';
import { ImagePokemon } from '@shared/components/image-pokemon/image-pokemon';
import { PokemonSearchComponent } from '@shared/features/pokemon-search/pokemon-search.component.ts/pokemon-search.component';
import { provideSearchStore } from '@shared/features/pokemon-search/search.token';
import { ToastService } from '@shared/features/toast/toast.service';
import { ListPokemonPageStore } from './list-store/list-pokemon-page.store';

const _store = ListPokemonPageStore;

@Component({
    selector: 'app-keep-pokemon-pages',
    imports: [FormsModule, ReactiveFormsModule, ImagePokemon, FormField, PokemonSearchComponent],
    providers: [provideSearchStore(_store)],
    templateUrl: './list-pokemon-pages.html',
    styleUrl: './list-pokemon-pages.css',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[class.grid-container]': 'true',
        '[class.full-width]': 'true',
    },
})
export class ListPokemonPages {
    protected readonly store = inject(_store);
    protected readonly clipboardService = inject(ClipboardService);
    private readonly filterService = inject(FilterService);
    private readonly shareListService = inject(ShareListService);
    private readonly toastService = inject(ToastService);

    filterAll: Signal<string> = computed(() =>
        this.filterService.buildAllPokemon(this.store.selectedPokemonWantKeep().toList()),
    );
    filterNeither: Signal<string> = computed(() =>
        this.filterService.buildNeitherPokemon(this.store.selectedPokemonWantKeep().toList()),
    );

    addListForm = form(signal({ listName: '' }), (path) => {
        required(path.listName, { message: 'Le nom de la liste est requis' });
    });
    generations = generationsPokemon;

    addList() {
        const text = this.addListForm.listName().value() as ListLabel;
        this.store.addList(text);
        this.addListForm.listName().value.set('');
    }

    shareList(): void {
        const selection = this.store.selection();
        const count = Object.keys(selection).length;
        if (count === 0) {
            this.toastService.prepare('❌ Erreur', 'Aucun pokémon sélectionné').showError();
            return;
        }
        const shareUrl = this.shareListService.generateShareUrl(selection);

        this.clipboardService.copyToClipboard(shareUrl);
        this.toastService.prepare('✓ Succès', `Lien copié! ${count} pokémons à partager`).showSuccess();
    }
}
