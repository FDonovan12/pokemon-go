import { Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ListLabel } from '@entities/label';
import { ListPokemonRepository } from '@repositories/list-pokemon-repository/list-pokemon.repository';
import { ShareListService } from '@services/share-list/share-list.service';
import { ToastService } from '@shared/features/toast/toast.service';
import { ListPokemonPageStore } from '../list-store/list-pokemon-page.store';

@Component({
    selector: 'app-share-list-receive',
    standalone: true,
    imports: [FormsModule],
    templateUrl: './share-list-receive.component.html',

    styleUrl: './share-list-receive.component.css',
})
export class ShareListReceiveComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly shareListService = inject(ShareListService);
    private readonly listPokemonRepository = inject(ListPokemonRepository);
    private readonly store = inject(ListPokemonPageStore);
    private readonly toastService = inject(ToastService);

    listName = '';
    isLoading = false;
    error: string | null = null;
    shareData = computed(() => {
        const compressedData = this.route.snapshot.paramMap.get('data');
        if (!compressedData) {
            this.error = 'Données de partage manquantes';
            return;
        }

        const data = this.shareListService.decompressShareData(compressedData);
        if (!data) {
            this.error = 'Les données de partage sont invalides ou corrompues';
            return;
        }
        this.error = null;
        return data;
    });
    pokemonCount = computed(() => Object.keys(this.shareData()?.selection ?? {}).length);

    async createList(): Promise<void> {
        if (!this.listName.trim()) {
            this.toastService.prepare('❌ Erreur', 'Entrez un nom pour la liste').showError();
            return;
        }

        if (!this.shareData()) {
            this.toastService.prepare('❌ Erreur', 'Données de partage manquantes').showError();
            return;
        }

        this.isLoading = true;
        try {
            const listLabel = this.listName.trim() as ListLabel;

            const selection = this.shareData()!.selection;
            const newList = this.store.addList(listLabel);

            await this.listPokemonRepository.setSelection(newList, selection);

            this.toastService
                .prepare('✓ Succès', `Liste "${listLabel}" créée avec ${Object.keys(selection).length} pokémons`)
                .showSuccess();
            this.router.navigate(['/keep']);
        } catch (err) {
            this.error = 'Erreur lors de la création de la liste';
            this.toastService.prepare('❌ Erreur', this.error).showError();
        } finally {
            this.isLoading = false;
        }
    }

    cancel(): void {
        this.router.navigate(['/keep']);
    }
}
