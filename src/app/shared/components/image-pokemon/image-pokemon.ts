import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Base, DynamaxApiEntry } from '@entities/pokemon';

@Component({
    selector: 'app-image-pokemon',
    imports: [],
    template: `
        <div class="pokemon-image">
            <img
                loading="lazy"
                [src]="isShiny() ? pokemon().imageShiny : pokemon().image"
                [alt]="pokemon().names.fr"
                [title]="pokemon().names.fr"
                [style.height.px]="height()"
                [style.aspect-ratio]="'1'"
            />

            @if (!pokemon().hasOwnImage) {
                <span class="pokemon-image__name">
                    {{ pokemon().names.fr }}
                </span>
            }
        </div>
    `,
    styles: `
        :host {
            display: inline-block;
            margin: 0.125em;
        }
        .pokemon-image {
            position: relative;
            display: inline-flex;
            align-items: center;
            justify-content: center;
        }

        .pokemon-image__name {
            position: absolute;
            bottom: 0;
            left: 50%;
            transform: translateX(-50%);

            width: 100%;
            max-width: 100%;
            box-sizing: border-box;

            text-align: center;
            overflow-wrap: anywhere;
            word-break: normal;

            font-size: 0.75rem;
            line-height: 1.1;

            pointer-events: none;
            z-index: 1;
            background-color: hsl(0 100 100 / 0.6);
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImagePokemon {
    pokemon = input.required<Base | DynamaxApiEntry>();
    height = input<number>(50);
    isShiny = input<boolean>(false);
}
